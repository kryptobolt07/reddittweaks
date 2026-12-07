import type {
  ActivityScan,
  BackfillHeapItem,
  BackfillPlan,
  BackfillProgressInfo,
  BackfillRoomState,
  BackfillThreadState,
  BridgeContext,
  BridgeIdentityInput,
  BridgeJob,
  BridgeProblemError,
  BridgeRequest,
  CacheCoverage,
  CompactBatchItem,
  CompactEvent,
  CompactEventContent,
  ConversationRecord,
  DateRangeInput,
  DirectoryScan,
  FreshRoomMeta,
  HeaderMap,
  HistoryRoomState,
  IdentityEntry,
  MatrixClient,
  MatrixEventContent,
  MatrixEventLike,
  MatrixEventWrapper,
  MatrixMember,
  MatrixRawEvent,
  MatrixRoom,
  MatrixThread,
  MediaInfo,
  NativeCaptureState,
  PersistedRoomCoverage,
  PersistedThreadInfo,
  ProfileEntry,
  QueryCriteria,
  RawBridgeContext,
  RawRoom,
  RawStateEvent,
  RenderedIdentity,
  RoomListResponse,
  RsHostElement,
  RsHistoryHost,
  SpanMeta,
  StoreControlResponse,
  TrafficResponse,
  TrafficWaiter,
  UsersController,
  WatchBinding,
  WeakOrDirectEventRef
} from './page-bridge/types';

/* Runs in Reddit's page world. Narrow read operations reuse its authenticated client.
 * Access tokens, cookies, and arbitrary URLs are never sent across this bridge. */
(() => {
  if (globalThis.window?.credentialless === true) return;
  if (window.credentialless === true) return;
  const requestEvent = 'rcs-v2-request' as const;
  const responseEvent = 'rcs-v2-response';
  const running = new Map<string, BridgeJob>();
  const knownConversations = new Map<string, ConversationRecord>();
  let knownOwner = '';
  let watchedClient: MatrixClient | null = null,
    watchedHost: RsHostElement | null = null,
    watchBinding: WatchBinding | null = null,
    lastWatchedClient: WeakRef<MatrixClient> | undefined,
    activityTimer: ReturnType<typeof setTimeout> | null = null;
  // The watched client while its own element is still on the page: identity reads need nothing else, so they skip
  // the full scan of Reddit's chat (every element and shadow root), which ran twice per saved-data read.
  function liveClient() {
    const host = watchedHost,
      client = watchedClient;
    return client &&
      host?.isConnected &&
      host.client === client &&
      client.getUserId?.() === watchedOwner &&
      watchedOwner
      ? client
      : null;
  }
  let watchedOwner = '';
  const captureSignatures = new Map<string, string>();
  const capturedIdentities = new Map<string, string>();
  const capturedCoverage = new Map<string, string>();
  const clearBaselines = new WeakMap<
    MatrixClient,
    { owner: string; rooms: Map<string, WeakOrDirectEventRef[]> }
  >();
  let nativeCapture: NativeCaptureState | null | undefined;
  let cacheConsumerReady = false;
  document.addEventListener('rcs-message-cache-listening', (event) => {
    const replay = !cacheConsumerReady || event?.detail === 'resume';
    cacheConsumerReady = true;
    if (replay && nativeCapture && liveClient()) {
      // The page client can become ready before isolated content scripts attach, or chat indexing may resume.
      // Replay its already-loaded snapshot once, rather than deduplicating data
      // that was emitted while nobody could persist it.
      captureSignatures.clear();
      capturedIdentities.clear();
      capturedCoverage.clear();
      nativeCapture.snapshots.clear();
      seedNativeTimelines(nativeCapture, { force: true });
      // The original connection announcement may have preceded the isolated
      // consumer too. Replay it so disk-only history imports without search.
      announceNativeCache(nativeCapture, { force: true });
    }
  });
  let watchedSignature = '';
  let watchTimer: ReturnType<typeof setTimeout> | undefined;
  const identityCaches = new Map<string, Map<string, IdentityEntry>>();
  const roomStateCaches = new Map<string, Map<string, { promise: Promise<RawStateEvent[]>; time: number }>>();
  const profileCaches = new Map<string, Map<string, ProfileEntry>>();
  const renderedIdentityCaches = new Map<string, Map<string, RenderedIdentity>>();
  const knownRoomStates = new Map<string, RawRoom>();
  const trafficWaiters = new Map<string, TrafficWaiter>();
  const localCooldowns = new Map<string, number>();
  const changedRooms = new Set<string>();
  const profileChangedRooms = new Set<string>();
  const nativeHandlers = new Map<string, (...values: unknown[]) => void>();
  let metadataVersion = 0;
  const histories = new RCSHistoryStore(20, (room) =>
    document.dispatchEvent(
      new CustomEvent('rcs-history-changed', {
        detail: JSON.stringify({ owner: room.owner, roomId: room.roomId, evicted: true })
      })
    )
  );
  const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  function problem(message: string): BridgeProblemError {
    const error = new Error(message) as BridgeProblemError;
    error.rcsMessage = message;
    return error;
  }
  const userHostTags = new Set([
    'rs-rooms-nav-room',
    'rs-room',
    'rs-room-info',
    'rs-timeline-event',
    'rs-room-settings'
  ]);
  // Walk element children directly instead of querySelectorAll('*') to avoid Oilpan NodeList churn.
  type BridgeRoot = Element | ShadowRoot;
  function descendants(
    scope: BridgeRoot | null | undefined,
    rsHosts: RsHostElement[] | null = null,
    seenRoots: Set<BridgeRoot> | null = null,
    seenHosts: Set<RsHostElement> | null = null
  ): BridgeRoot[] {
    if (!scope) return [];
    const roots: BridgeRoot[] = [],
      rootSet = seenRoots || new Set<BridgeRoot>(),
      hostSet = seenHosts || (rsHosts ? new Set<RsHostElement>() : null);
    const pushRoot = (part: BridgeRoot | null | undefined) => {
      if (part && !rootSet.has(part)) {
        rootSet.add(part);
        roots.push(part);
      }
    };
    const noteHost = (el: BridgeRoot) => {
      if (rsHosts && (el as Element).localName?.startsWith('rs-') && !hostSet!.has(el as RsHostElement)) {
        hostSet!.add(el as RsHostElement);
        rsHosts.push(el as RsHostElement);
      }
    };
    noteHost(scope);
    pushRoot(scope);
    if ((scope as Element).shadowRoot) pushRoot((scope as Element).shadowRoot);
    for (let i = 0; i < roots.length; i++) {
      const stack: (Element | null)[] = [roots[i].firstElementChild];
      while (stack.length) {
        const element = stack.pop();
        if (!element) continue;
        if (element.nextElementSibling) stack.push(element.nextElementSibling);
        if (element.hasAttribute?.('data-rcs-ui')) continue;
        noteHost(element);
        if (element.shadowRoot) pushRoot(element.shadowRoot);
        if (element.firstElementChild) stack.push(element.firstElementChild);
      }
    }
    return roots;
  }
  let matrixHint: WeakRef<RsHostElement> | undefined;
  function context(): RawBridgeContext {
    const direct = document.querySelector('rs-app');
    const isShell = (element: Element) =>
      element.shadowRoot?.querySelector('#resizable, button[aria-label="Maximize chat view"]');
    const shells = [
      ...document.querySelectorAll('shreddit-app > div, body > div, reddit-chat-host > div')
    ].filter(isShell);
    const rootSet = new Set<BridgeRoot>(),
      hostSet = new Set<RsHostElement>(),
      roots: BridgeRoot[] = [],
      rsHosts: RsHostElement[] = [];
    for (const scope of [...(direct ? [direct] : []), ...shells])
      roots.push(...descendants(scope, rsHosts, rootSet, hostSet));
    const all = (selector: string) => [
      ...new Set(roots.flatMap((root) => [...root.querySelectorAll(selector)]))
    ];
    const find = (selector: string) => {
      for (const root of roots) {
        const hit = root.querySelector(selector);
        if (hit) return hit;
      }
      return undefined;
    };
    const connectedMatrix = matrixHint?.deref();
    const matrix = (rsHosts.find((host) => host.localName === 'rs-matrix-client') ||
      find('rs-matrix-client') ||
      direct?.querySelector('rs-matrix-client') ||
      document.querySelector('rs-matrix-client') ||
      (connectedMatrix?.isConnected ? connectedMatrix : null)) as RsHostElement | null | undefined;
    const userHosts = rsHosts.filter((host) => userHostTags.has(host.localName));
    const users = userHosts
      .flatMap((host) => [host.users, host.usersController, host.roomController?.users])
      .find((controller) => typeof controller?.getRedditUserById === 'function');
    for (const host of userHosts)
      if (host.localName === 'rs-timeline-event')
        try {
          stampNativeEvent(host, matrix?.client || liveClient());
        } catch {
          /* Future native models must fail open. */
        }
    const history = (rsHosts.find((host) => host.localName === 'rs-history') || find('rs-history')) as
      | RsHistoryHost
      | null
      | undefined;
    return { client: matrix?.client, matrix, users, history, all, rsHosts };
  }
  function stampNativeEvent(host: RsHostElement, client: MatrixClient | null = liveClient()) {
    const value = host.event,
      raw = (value as MatrixEventWrapper | undefined)?.event || (value as MatrixRawEvent | undefined),
      id = (value as MatrixEventWrapper | undefined)?.getId?.() || raw?.event_id,
      sender = (value as MatrixEventWrapper | undefined)?.getSender?.() || raw?.sender,
      owner = client?.getUserId?.();
    const attribute = (key: string, value: string | undefined) => {
      if (value && host.getAttribute(key) !== value) host.setAttribute(key, value);
      else if (!value && host.hasAttribute(key)) host.removeAttribute(key);
    };
    attribute('data-rcs-event-id', id);
    attribute('data-rcs-sender', sender);
    attribute('data-rcs-author-self', sender && owner ? String(sender === owner) : '');
  }
  RCSNativeIdentities!.configure(
    context as unknown as Parameters<NonNullable<typeof RCSNativeIdentities>['configure']>[0],
    stampNativeEvent
  );
  async function identityReady(job: BridgeJob): Promise<BridgeContext> {
    for (let i = 0; i < 1200; i++) {
      check(job);
      const ctx = context();
      if (ctx.client?.getUserId?.()) return ctx as BridgeContext;
      await delay(25);
    }
    throw problem('Reddit chat is still connecting. Try search again in a moment.');
  }
  async function ready(job: BridgeJob, { navigation = false } = {}): Promise<BridgeContext> {
    for (let i = 0; i < 120; i++) {
      check(job);
      const current = context();
      if (
        typeof current.client?.http?.authedRequest === 'function' &&
        typeof current.history?.navigate === 'function' &&
        current.client.getUserId?.() &&
        (navigation || current.client.isInitialSyncComplete?.())
      ) {
        // Directory/history reads need all native cache pages. Native navigation
        // can initialize its own target once the authenticated router exists;
        // waiting for unrelated startup sync/cache pages blocks saved results.
        if (!navigation) await current.client.syncApi?.savedSyncPromise;
        check(job);
        return current as BridgeContext;
      }
      await delay(250);
    }
    throw problem('Reddit chat is still connecting. Try search again in a moment.');
  }
  function check(job: BridgeJob) {
    if (job.cancelled) throw new DOMException('Search cancelled', 'AbortError');
    if (
      job.owner &&
      (watchBinding !== job.binding || !liveClient() || RCSChatOwnership!.foreign(watchedClient))
    )
      throw problem('Reddit account changed. Please retry.');
  }
  function emit(request: BridgeRequest | undefined, fields: Record<string, unknown>) {
    if (request!.broadcast) {
      request!.broadcast(fields);
      return;
    }
    document.dispatchEvent(
      new CustomEvent(responseEvent, {
        detail: JSON.stringify({ channel: request!.channel, id: request!.id, ...fields })
      })
    );
  }
  function unreadCount(room: MatrixRoom | null | undefined, raw: RawRoom = {} as RawRoom) {
    let count: number | undefined;
    try {
      count = room?.getUnreadNotificationCount?.('total');
    } catch {}
    count ??= raw.unread_notifications?.notification_count;
    return Number.isFinite(count) && count! >= 0 ? count : undefined;
  }
  function directoryContext(ctx: BridgeContext) {
    const owner = ctx.client.getUserId();
    const rooms = (ctx.client.getRooms?.() || []).filter((room) => owned(ctx, room?.roomId));
    const map = ctx.client.getAccountData?.('m.direct')?.getContent() || {};
    const idSet = new Set<string>();
    const roomMeta: Record<string, Record<string, unknown>> = {};
    for (const room of rooms) {
      if (typeof room?.roomId === 'string') idSet.add(room.roomId);
      const event =
        room.getStateEvents?.('com.reddit.chat.type', '') ||
        room.currentState?.getStateEvents?.('com.reddit.chat.type', '');
      const unread = unreadCount(room);
      roomMeta[room.roomId] = {
        membership: room.getMyMembership?.() || '',
        type: event?.getContent?.()?.type || '',
        name: room.name || '',
        ...(unread !== undefined ? { unreadCount: unread } : {}),
        hasParticipants: (room.getMembers?.() || []).some(
          (member) => member.userId !== owner && ['join', 'invite'].includes(member.membership)
        )
      };
    }
    for (const list of Object.values(map))
      if (Array.isArray(list))
        for (const id of list)
          if (
            typeof id === 'string' &&
            (!ctx.client.getRoom?.(id) || owned(ctx, id)) &&
            (knownConversations.has(id) || owned(ctx, id))
          )
            idSet.add(id);
    const ids = [...idSet].sort();
    return {
      owner,
      ids,
      roomMeta,
      revision: JSON.stringify(ids),
      metadataVersion,
      changedIds: [...changedRooms],
      profileChangedIds: [...profileChangedRooms]
    };
  }
  // Reddit's chat cache can still hold the previous account's rooms after a switch. Nothing of a room is saved until it
  // is known to be this account's (chat-ownership.js).
  function owned(ctx: BridgeContext, roomId: string, events?: unknown[]) {
    return RCSChatOwnership!.owns(ctx.client, roomId, events as RCSOwnershipEvent[] | undefined);
  }
  const SERVER_SOURCES = new Set(['directory', 'navigation', 'history-page', 'backfill']);
  document.addEventListener('rcs-chat-rooms-confirmed', () => {
    const state = nativeCapture;
    if (!state || !liveClient()) return;
    seedNativeTimelines(state);
    if (state.importHeld) {
      state.importHeld = false;
      state.attachment = crypto.randomUUID();
      announceNativeCache(state, { force: true });
    }
    signalDirectory('Room');
  });
  // Held rooms have no proof in the cache either way: ask the server once which rooms this account has.
  // Counted from its start: one read at a time, and none for five minutes after one that failed.
  let ownershipTimer: ReturnType<typeof setTimeout> | null = null;
  function checkHeldRooms(state: NativeCaptureState | null | undefined) {
    if (
      !state ||
      ownershipTimer ||
      Date.now() < (state.askAfter || 0) ||
      !cacheConsumerReady ||
      !RCSChatOwnership!.needsCheck(state.client)
    )
      return;
    ownershipTimer = setTimeout(async () => {
      ownershipTimer = null;
      const current = () =>
        nativeCapture === state && liveClient() && RCSChatOwnership!.needsCheck(state.client);
      const client = state.client,
        job: BridgeJob = { owner: state.owner, binding: watchBinding, priority: 'background', loaded: 0 };
      if (!current() || typeof client.getRoomList !== 'function' || !client.isInitialSyncComplete?.()) return;
      state.askAfter = Date.now() + 300000;
      try {
        // Answers only while chat search is on.
        if (!(await storeControl('coverage', state.owner, { roomIds: [] }, job)) || !current()) return;
        let cursor: string | null = null;
        const seen = new Set<string>();
        while (true) {
          const options: Record<string, unknown> = { page_size: 200 };
          if (cursor) options.next_batch = cursor;
          const data = await retryRead(() => client.getRoomList!(options), job);
          check(job);
          if (!data || typeof data !== 'object' || (data.rooms != null && !Array.isArray(data.rooms))) return;
          for (const raw of data.rooms || []) RCSChatOwnership!.confirm(client, raw?.room_id);
          const next = data.next_batch;
          if (!next) break;
          if (typeof next !== 'string' || seen.has(next) || !data.rooms?.length) return;
          seen.add(next);
          cursor = next;
        }
        RCSChatOwnership!.checked(client);
        state.askAfter = 0;
      } catch {
        /* Asked again after a later sync. */
      }
    }, 3000);
  }
  function detachNativeClient() {
    clearTimeout(ownershipTimer!);
    ownershipTimer = null;
    clearTimeout(watchTimer);
    clearTimeout(activityTimer!);
    activityTimer = null;
    const client = watchedClient;
    watchBinding = null;
    watchedClient = null;
    watchedHost = null;
    watchedOwner = '';
    nativeCapture = null;
    RCSNativeIdentities!.setClient(null);
    const off = client?.off || client?.removeListener;
    if (off)
      for (const [type, handler] of nativeHandlers)
        try {
          off.call(client, type, handler);
        } catch {
          /* Keep detaching the other listeners. */
        }
    nativeHandlers.clear();
    changedRooms.clear();
    profileChangedRooms.clear();
    metadataVersion = 0;
    captureSignatures.clear();
    capturedIdentities.clear();
    capturedCoverage.clear();
  }
  function watchDirectory({ client, matrix }: BridgeContext) {
    const owner = client?.getUserId?.();
    if (!owner || !matrix?.isConnected || matrix.client !== client) return;
    if (watchedClient === client && watchedOwner === owner && watchedHost === matrix) return;
    detachNativeClient();
    if (knownOwner !== owner) {
      if (knownOwner) classifier.wanted.clear();
      knownConversations.clear();
      knownRoomStates.clear();
      histories.clear();
      knownOwner = owner;
    }
    watchedClient = client;
    watchedOwner = owner;
    watchedHost = matrix;
    lastWatchedClient = new WeakRef(client);
    RCSNativeIdentities!.setClient(client);
    RCSChatOwnership!.track(client);
    // Retain only the native client, never the DOM discovery context and its shadow roots.
    const binding: WatchBinding = { client, owner };
    watchBinding = binding;
    nativeCapture = {
      ...binding,
      pending: new Map(),
      snapshots: new Map(),
      task: null,
      recovery: null,
      incomplete: false,
      missing: new Set()
    };
    watchedSignature = JSON.stringify(directoryContext(binding));
    queueMicrotask(() => pumpClassifier());
    // Native callbacks must never interrupt Reddit or write an event using a
    // replacement client's account. A queued old callback is ignored too.
    const guarded =
      (operation: (...values: unknown[]) => void) =>
      (...values: unknown[]) => {
        try {
          if (watchBinding !== binding || !liveClient()) return;
          operation(...values);
        } catch {
          /* Future native event models must fail open. */
        }
      };
    if (client.on)
      for (const type of [
        'sync',
        'Room',
        'deleteRoom',
        'accountData',
        'Room.name',
        'Room.timeline',
        'Room.localEchoUpdated',
        'Room.receipt',
        'Room.unreadNotifications',
        'Room.redaction',
        'Thread.update',
        'Thread.newReply',
        'RoomState.events',
        'RoomMember.name',
        'event'
      ]) {
        const handler = guarded((...values: unknown[]) => {
          if (type === 'Room.receipt' || type === 'Room.unreadNotifications') {
            // Receipts arrive in bursts (every member, every room); one snapshot of every room per burst is enough.
            if (!activityTimer)
              activityTimer = setTimeout(() => {
                activityTimer = null;
                guarded(() =>
                  document.dispatchEvent(
                    new CustomEvent('rcs-conversation-activity', {
                      detail: JSON.stringify(directoryContext(binding))
                    })
                  )
                )();
              }, 100);
            return;
          }
          if (type === 'event') nativeHistoryEvent(values[0] as MatrixEventLike);
          else {
            if (
              ['Room.timeline', 'Room.localEchoUpdated', 'Room.redaction', 'RoomState.events'].includes(type)
            )
              nativeHistoryEvent(values[0] as MatrixEventLike, (values[1] as MatrixRoom | undefined)?.roomId);
            if (type === 'Thread.update' || type === 'Thread.newReply') {
              const thread = values.find((value) => (value as MatrixThread | undefined)?.rootEvent) as
                  | MatrixThread
                  | undefined,
                root = thread?.rootEvent as (MatrixEventWrapper & { room_id?: string }) | undefined;
              const roomId = thread?.roomId || root?.getRoomId?.() || root?.event?.room_id || root?.room_id;
              if (root) nativeHistoryEvent(root, roomId);
              const native = roomId && client.getRoom?.(roomId);
              if (
                (native as MatrixRoom | undefined)?.roomId === roomId &&
                typeof (native as MatrixRoom | undefined)?.getThreads === 'function'
              )
                captureNativeRoom(binding, native as MatrixRoom);
              else seedNativeTimelines(binding);
            }
            if (type === 'sync') {
              announceNativeCache(binding);
              if (nativeCapture) checkHeldRooms(nativeCapture);
              // Steady-state SYNCING -> SYNCING heartbeats already deliver any actual changes via
              // targeted Room / Room.timeline / RoomState / Thread / accountData events; avoid
              // re-scanning all 1,000+ rooms (client.getRooms + getThreads + directoryContext) on every heartbeat.
              if (values[0] === 'SYNCING' && values[1] === 'SYNCING') return;
              seedNativeTimelines(binding);
            }
            if (type === 'Room') captureNativeRoom(binding, values[0] as MatrixRoom);
            signalDirectory(type, ...values);
          }
        });
        nativeHandlers.set(type, handler);
        client.on(type, handler);
      }
    seedNativeTimelines(binding);
    announceNativeCache(binding);
  }
  function announceNativeCache(ctx: BridgeContext, { force = false } = {}) {
    const state = nativeCapture;
    if (state?.client !== ctx.client || state.owner !== ctx.client.getUserId()) return;
    const db = ctx.client.store?.backend?.db,
      sourceReady = db?.name === 'reddit-chat-store' && db.objectStoreNames?.contains('room_timeline');
    if (!force && state.announced && (!sourceReady || state.localSource === db)) return;
    if (sourceReady && state.localSource && state.localSource !== db) state.attachment = crypto.randomUUID();
    state.announced = true;
    state.localSource = sourceReady ? db : null;
    state.attachment ||= crypto.randomUUID();
    document.dispatchEvent(
      new CustomEvent('rcs-message-cache-connected', {
        detail: JSON.stringify({
          owner: state.owner,
          attachment: state.attachment,
          sourceReady: Boolean(sourceReady)
        })
      })
    );
  }
  function cacheIdentity(ctx: BridgeContext, id: string) {
    const person = historyIdentity(ctx, id);
    return {
      id,
      ...person,
      availabilityKnown: person.self || Boolean(profileCache(ctx).get(id)?.availabilityKnown)
    };
  }
  function previewURL(value: unknown) {
    if (typeof value !== 'string' || !value || value.length > 2000) return '';
    try {
      const url = new URL(value);
      if (url.protocol !== 'https:' || url.username || url.password || url.hash) return '';
      for (const key of url.searchParams.keys())
        if (/token|auth|signature|credential|password|(?:^|[_-])key(?:$|[_-])/i.test(key)) return '';
      return url.href;
    } catch {
      return '';
    }
  }
  function imageDimensions(info: MediaInfo | null | undefined) {
    const w = info?.w ?? info?.width,
      h = info?.h ?? info?.height;
    return Number.isFinite(w) && Number.isFinite(h) && w! >= 1 && h! >= 1 && w! <= 100000 && h! <= 100000
      ? { attachmentWidth: Math.round(w!), attachmentHeight: Math.round(h!) }
      : {};
  }
  function previewMetadata(
    content: MatrixEventContent | null | undefined,
    type: string,
    client: MatrixClient | null | undefined
  ) {
    const attachmentType =
      type === 'm.sticker'
        ? 'image'
        : (
            { 'm.image': 'image', 'm.video': 'video', 'm.audio': 'audio', 'm.file': 'file' } as Record<
              string,
              string
            >
          )[content?.msgtype!] || '';
    const attachmentMime =
      typeof content?.info?.mimetype === 'string'
        ? content.info.mimetype.slice(0, 200).trim().toLowerCase().split(';')[0]
        : '';
    let attachmentPreview = '',
      dimensions: { attachmentWidth?: number; attachmentHeight?: number } = {};
    if (attachmentType === 'image')
      for (const [reference, info] of [
        [content?.url, content?.info],
        [content?.info?.thumbnail_url, content?.info?.thumbnail_info],
        [content?.rcs_preview_url, content?.info]
      ] as [string | undefined, MediaInfo | undefined][]) {
        let source = reference;
        // Request a bounded high-density preview from the original media, rather
        // than resizing an already-small thumbnail. Never download bytes here.
        if (typeof source === 'string' && source.startsWith('mxc://'))
          try {
            source = client?.mxcUrlToHttp?.(source, 384, 256, 'scale') || '';
          } catch {
            source = '';
          }
        attachmentPreview = previewURL(source);
        if (attachmentPreview) {
          dimensions = imageDimensions(info);
          break;
        }
      }
    return { attachmentType, attachmentMime, attachmentPreview, ...dimensions };
  }
  function compactCacheEvent(
    value: MatrixEventLike,
    roomId: string | undefined,
    client: MatrixClient | null | undefined
  ): CompactEvent | undefined {
    const raw = (value as MatrixEventWrapper)?.event || (value as MatrixRawEvent);
    if (
      typeof raw?.event_id !== 'string' ||
      !raw.event_id ||
      raw.event_id.startsWith('~') ||
      !['m.room.message', 'm.sticker', 'm.room.redaction'].includes(raw.type)
    )
      return;
    const id = raw.room_id || (value as MatrixEventWrapper)?.getRoomId?.() || roomId;
    if (!id) return;
    const content = raw.content || {},
      keep = (source: MatrixEventContent): CompactEventContent => {
        const result: CompactEventContent = {};
        for (const key of ['body', 'msgtype', 'm.relates_to'])
          if (source?.[key] !== undefined) result[key] = source[key];
        if (typeof source?.info?.mimetype === 'string')
          result.info = { mimetype: source.info.mimetype.slice(0, 200) };
        const media = previewMetadata(source, raw.type, client);
        if (media.attachmentPreview) result.rcs_preview_url = media.attachmentPreview;
        if (media.attachmentWidth) {
          result.info = { ...result.info, w: media.attachmentWidth, h: media.attachmentHeight };
        }
        return result;
      };
    const saved: CompactEvent = {
      event_id: raw.event_id,
      room_id: id,
      type: raw.type,
      sender: raw.sender,
      origin_server_ts: raw.origin_server_ts,
      seq_id: raw.seq_id,
      content: keep(content)
    };
    if (content['m.new_content']) saved.content['m.new_content'] = keep(content['m.new_content']);
    if (content.redacts) saved.content.redacts = content.redacts;
    if (raw.redacts) saved.redacts = raw.redacts;
    const relations = raw.unsigned?.['m.relations'];
    if (relations?.['m.thread']) {
      const tLatest = relations['m.thread'].latest_event?.origin_server_ts;
      saved.unsigned = {
        'm.relations': {
          'm.thread': {
            count: relations['m.thread'].count,
            ...(Number.isFinite(tLatest) && tLatest! > 0
              ? { latest_event: { origin_server_ts: tLatest! } }
              : {})
          }
        }
      };
    }
    if (raw.unsigned?.redacted_because)
      saved.unsigned = {
        ...saved.unsigned,
        redacted_because: { event_id: raw.unsigned.redacted_because.event_id }
      };
    return saved;
  }
  function* compactCacheValues(
    values: MatrixEventLike[],
    roomId: string | undefined,
    client: MatrixClient | null | undefined
  ): Generator<CompactBatchItem> {
    for (const value of values) {
      const saved = compactCacheEvent(value, roomId, client);
      if (saved) yield { saved, signature: JSON.stringify(saved) };
    }
  }
  function publishCache(
    ctx: BridgeContext,
    roomId: string | undefined,
    values: MatrixEventLike[] = [],
    source = 'native',
    coverage?: CacheCoverage,
    identityIds: Iterable<string> = [],
    span?: SpanMeta
  ) {
    return publishCacheBatch(
      ctx,
      roomId,
      compactCacheValues(values, roomId, ctx.client),
      source,
      coverage,
      identityIds,
      span
    );
  }
  function publishCacheBatch(
    ctx: BridgeContext,
    roomId: string | undefined,
    values: Iterable<CompactBatchItem>,
    source: string,
    coverage?: CacheCoverage,
    identityIds: Iterable<string> = [],
    span?: SpanMeta
  ) {
    const owner = ctx.client.getUserId();
    if (
      !owner ||
      owner !== watchedOwner ||
      ctx.client !== watchedClient ||
      RCSChatOwnership!.foreign(ctx.client)
    )
      return;
    // A reply from the server to this account's own request is the proof; anything read from the cache needs some.
    const fromServer = SERVER_SOURCES.has(source);
    if (fromServer) RCSChatOwnership!.confirm(ctx.client, roomId!);
    else if (roomId && !owned(ctx, roomId)) return;
    const events: CompactEvent[] = [],
      ids = new Set(identityIds),
      identities: ReturnType<typeof cacheIdentity>[] = [];
    for (const { saved, signature } of values) {
      if (saved.room_id !== roomId && !owned(ctx, saved.room_id)) continue;
      const key = saved.room_id + '\n' + saved.event_id;
      const changed = captureSignatures.get(key) !== signature;
      if (changed) {
        events.push(saved);
        captureSignatures.delete(key);
        captureSignatures.set(key, signature);
      }
      if (saved.sender && (changed || !capturedIdentities.has(saved.sender))) ids.add(saved.sender);
    }
    // Bound dedup memory independently of the twenty-room search working set.
    while (captureSignatures.size > 10000) captureSignatures.delete(captureSignatures.keys().next().value!);
    for (const id of ids) {
      const person = cacheIdentity(ctx, id),
        signature = JSON.stringify(person);
      if (capturedIdentities.get(id) !== signature) {
        capturedIdentities.set(id, signature);
        identities.push(person);
      }
    }
    while (capturedIdentities.size > 10000)
      capturedIdentities.delete(capturedIdentities.keys().next().value!);
    if (coverage) {
      coverage = {
        complete: Boolean(coverage.complete),
        dateComplete: Boolean(coverage.dateComplete),
        ...(coverage.dates ? { dates: coverage.dates } : {})
      };
      const signature = JSON.stringify(coverage);
      if (capturedCoverage.get(roomId!) === signature) coverage = undefined;
      else capturedCoverage.set(roomId!, signature);
    }
    if (!events.length && !identities.length && !coverage && !span) return;
    const detail = JSON.stringify({
      owner,
      roomId,
      events,
      identities,
      source,
      ...(coverage ? { coverage } : {}),
      ...(span ? { span } : {})
    });
    document.dispatchEvent(new CustomEvent('rcs-message-cache-batch', { detail }));
    return { events: events.length, bytes: detail.length * 2 };
  }
  function storeControl(
    action: string,
    owner: string,
    payload: Record<string, unknown> = {},
    job?: BridgeJob
  ): Promise<StoreControlResponse | null> {
    if (!cacheConsumerReady) return Promise.resolve(null);
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined,
        monitor: ReturnType<typeof setInterval> | undefined;
      const finish = (err: unknown, val?: StoreControlResponse | null) => {
        document.removeEventListener('rcs-store-control-response', onReply);
        clearTimeout(timer);
        clearInterval(monitor);
        err ? reject(err) : resolve(val!);
      };
      const onReply = (event: CustomEvent<string>) => {
        let value: StoreControlResponse;
        try {
          value = JSON.parse(event.detail);
        } catch {
          return;
        }
        if (value?.id !== id || value.owner !== owner) return;
        if (job)
          try {
            check(job);
          } catch (err) {
            finish(err);
            return;
          }
        finish(null, value.ok ? value : null);
      };
      document.addEventListener('rcs-store-control-response', onReply);
      timer = setTimeout(() => finish(null, null), 8000);
      if (job)
        monitor = setInterval(() => {
          try {
            check(job);
          } catch (err) {
            finish(err);
          }
        }, 50);
      document.dispatchEvent(
        new CustomEvent('rcs-store-control-request', {
          detail: JSON.stringify({ id, owner, action, ...payload })
        })
      );
    });
  }
  function nativeRoomEvents(
    native: MatrixRoom,
    before?: WeakOrDirectEventRef[] | null
  ): MatrixEventLike[] | null {
    const live =
      native.getLiveTimeline?.()?.getEvents?.() || native.getUnfilteredTimelineSet?.()?.getEvents?.() || [];
    const threads = native.getThreads?.() || [];
    if (before) {
      let pos = 0,
        same = true;
      for (let i = 0; i < live.length; i++) {
        if (pos >= before.length || nativeEventRef(live[i]) !== readEventRef(before[pos++])) {
          same = false;
          break;
        }
      }
      if (same) {
        for (let t = 0; t < threads.length && same; t++) {
          const thread = threads[t];
          if (thread?.rootEvent) {
            if (pos >= before.length || nativeEventRef(thread.rootEvent) !== readEventRef(before[pos++])) {
              same = false;
              break;
            }
          }
          const tEvents = thread?.events || thread?.getEvents?.() || [];
          for (let j = 0; j < tEvents.length; j++) {
            const ev = tEvents[j];
            if (!ev) continue;
            if (pos >= before.length || nativeEventRef(ev) !== readEventRef(before[pos++])) {
              same = false;
              break;
            }
          }
        }
      }
      if (same && pos === before.length) return null;
    }
    const values = live.slice();
    for (let t = 0; t < threads.length; t++) {
      const thread = threads[t];
      if (thread?.rootEvent) values.push(thread.rootEvent);
      const tEvents = thread?.events || thread?.getEvents?.() || [];
      for (let j = 0; j < tEvents.length; j++) if (tEvents[j]) values.push(tEvents[j]);
    }
    return values;
  }
  const nativeEventRef = (value: MatrixEventLike): MatrixRawEvent =>
    (value as MatrixEventWrapper)?.event || (value as MatrixRawEvent);
  const weakEventRef = (value: MatrixRawEvent): WeakOrDirectEventRef =>
    value && typeof value === 'object' ? new WeakRef(value) : value;
  const readEventRef = (value: WeakOrDirectEventRef): MatrixRawEvent | undefined =>
    value instanceof WeakRef ? value.deref() : value;
  function clearBaseline(state: NativeCaptureState) {
    const baseline = clearBaselines.get(state.client);
    return baseline?.owner === state.owner ? baseline.rooms : null;
  }
  function runNativeCapture(state: NativeCaptureState) {
    if (state.task || state !== nativeCapture) return state.task;
    const guard = () => {
      if (state !== nativeCapture || !liveClient()) throw problem('Reddit account changed. Please retry.');
    };
    state.task = Promise.resolve()
      .then(async () => {
        let units = 0,
          bytes = 0;
        const barrier = async (force = false) => {
          if (!units && !force) return;
          if (!cacheConsumerReady) {
            units = 0;
            bytes = 0;
            return;
          }
          await flushNativeCache({ owner: state.owner }, guard);
          units = 0;
          bytes = 0;
        };
        do {
          while (state.pending.size) {
            guard();
            const [key, job] = state.pending.entries().next().value!;
            state.pending.delete(key);
            if (job.identities) {
              const sent = publishCache(state, undefined, [], 'cache-recovery', undefined, job.identities);
              if (sent) {
                units++;
                bytes += sent.bytes;
              }
              if (bytes >= 512 * 1024) await barrier();
              continue;
            }
            const before = state.snapshots.get(key);
            let values: MatrixEventLike[] | null;
            try {
              if (job.history) {
                values = [...job.history.events.values()] as MatrixEventLike[];
                if (
                  !job.force &&
                  before?.length === values.length &&
                  values.every((value, i) => nativeEventRef(value) === readEventRef(before[i]))
                )
                  continue;
              } else {
                values = nativeRoomEvents(job.native!, job.force ? null : before);
                if (!values) continue;
              }
              // Held: nothing is remembered about it, so its confirmation captures it like a new room.
              if (!owned(state, job.roomId!, values)) {
                checkHeldRooms(state);
                continue;
              }
              if (job.native) rememberMembers(stateOf(cachedRoom(job.native)), state);
            } catch {
              state.incomplete = true;
              continue;
            }
            const cleared = clearBaseline(state),
              clearedRoom = !before && cleared?.get(key);
            const refs = values.map(nativeEventRef);
            if (
              !job.force &&
              (clearedRoom as WeakOrDirectEventRef[] | undefined)?.length === refs.length &&
              refs.every((ref, i) => ref === readEventRef((clearedRoom as WeakOrDirectEventRef[])[i]))
            ) {
              state.snapshots.set(key, refs.map(weakEventRef));
              continue;
            }
            try {
              let chunk: CompactBatchItem[] = [],
                chunkBytes = 0;
              const send = async () => {
                if (!chunk.length) return;
                const sent = publishCacheBatch(
                  state,
                  job.roomId,
                  chunk,
                  job.force ? 'cache-recovery' : 'native-memory'
                );
                for (const { saved } of chunk) {
                  const key = saved.room_id + '\n' + saved.event_id;
                  if (captureSignatures.has(key)) state.missing.delete(key);
                }
                chunk = [];
                chunkBytes = 0;
                if (sent) {
                  units += Math.max(1, sent.events);
                  bytes += sent.bytes;
                }
                if (units >= 200 || bytes >= 512 * 1024) await barrier();
              };
              for (const value of values) {
                guard();
                if (
                  job.wanted &&
                  !job.wanted.has(
                    ((value as MatrixEventWrapper)?.event || (value as MatrixRawEvent))?.event_id
                  )
                )
                  continue;
                const saved = compactCacheEvent(value, job.roomId, state.client);
                if (!saved) continue;
                const signature = JSON.stringify(saved),
                  size = signature.length * 2;
                if (chunk.length && (chunk.length >= 200 || chunkBytes + size > 256 * 1024)) await send();
                chunk.push({ saved, signature });
                chunkBytes += size;
              }
              await send();
              if (!job.force || !job.wanted) {
                state.snapshots.set(key, refs.map(weakEventRef));
                cleared?.delete(key);
              }
            } catch (error) {
              state.pending.set(key, job);
              throw error;
            }
          }
          await barrier(Boolean(state.recovery));
          guard();
        } while (state.pending.size);
        if (state.recovery) {
          document.dispatchEvent(
            new CustomEvent('rcs-message-cache-recovered', {
              detail: JSON.stringify({
                owner: state.owner,
                id: state.recovery,
                complete: !state.incomplete && !state.missing.size
              })
            })
          );
          state.recovery = null;
          state.incomplete = false;
          state.missing.clear();
        }
        document.dispatchEvent(
          new CustomEvent('rcs-message-cache-snapshot-saved', {
            detail: JSON.stringify({ owner: state.owner })
          })
        );
      })
      .catch(() => {
        state.failed = true; /* Retain the room job for a later native event/read retry. */
      })
      .finally(() => {
        state.task = null;
        if (state === nativeCapture && state.pending.size && !state.failed) runNativeCapture(state);
      });
    // A failed writer must not create a timed retry loop. A new native signal
    // can resume the pending room jobs after the storage problem is resolved.
    return state.task;
  }
  function captureNativeRoom(ctx: BridgeContext, native: MatrixRoom) {
    const state = nativeCapture;
    if (!native?.roomId || state?.client !== ctx.client || state.owner !== ctx.client.getUserId()) return;
    state.pending.set(native.roomId, { native, roomId: native.roomId });
    state.failed = false;
    return runNativeCapture(state);
  }
  function seedNativeTimelines(ctx: BridgeContext, { force = false } = {}) {
    const state = nativeCapture;
    if (state?.client !== ctx.client || state.owner !== ctx.client.getUserId()) return;
    const rooms = ctx.client.getRooms?.() || [],
      ids = new Set(rooms.map((room) => room.roomId));
    for (const id of state.snapshots.keys()) if (!ids.has(id)) state.snapshots.delete(id);
    const cleared = clearBaseline(state);
    for (const id of cleared?.keys() || []) if (!ids.has(id)) cleared!.delete(id);
    for (const native of rooms)
      if (native?.roomId) state.pending.set(native.roomId, { native, roomId: native.roomId, force });
    state.failed = false;
    return runNativeCapture(state);
  }
  function flushNativeCache(job: { owner: string }, guard: () => void) {
    const owner = job.owner,
      id = crypto.randomUUID();
    return new Promise<void>((resolve, reject) => {
      let timeout: ReturnType<typeof setTimeout> | undefined,
        monitor: ReturnType<typeof setInterval> | undefined;
      const finish = (error: unknown) => {
        document.removeEventListener('rcs-message-cache-flushed', acknowledge);
        clearTimeout(timeout);
        clearInterval(monitor);
        error ? reject(error) : resolve();
      };
      const acknowledge = (event: CustomEvent<string>) => {
        let value: { id?: string; owner?: string; ok?: boolean };
        try {
          value = JSON.parse(event.detail);
        } catch {
          return;
        }
        if (value?.id !== id || value.owner !== owner) return;
        try {
          guard();
        } catch (error) {
          finish(error);
          return;
        }
        finish(value.ok === true ? null : problem('Saved messages could not be written. Please retry.'));
      };
      document.addEventListener('rcs-message-cache-flushed', acknowledge);
      timeout = setTimeout(
        () => finish(problem('Saving Reddit’s local messages timed out. Please retry.')),
        30000
      );
      monitor = setInterval(() => {
        try {
          guard();
        } catch (error) {
          finish(error);
        }
      }, 50);
      // Register the waiter before dispatch: a memory-backed client may ack synchronously.
      document.dispatchEvent(
        new CustomEvent('rcs-message-cache-flush', { detail: JSON.stringify({ owner, id }) })
      );
    });
  }
  // Rooms in Reddit's cache that name the account: its membership event, or a message it sent. Keys only, no bodies.
  function roomsNamingOwner(db: IDBDatabase, owner: string) {
    return new Promise<Set<string>>((resolve) => {
      const found = new Set<string>();
      let left = 0,
        tx: IDBTransaction | undefined;
      // A stalled read only means less proof.
      const timer = setTimeout(() => {
        try {
          tx?.abort();
        } catch {}
        finish();
      }, 10000);
      const finish = () => {
          clearTimeout(timer);
          resolve(found);
        },
        done = () => {
          if (!--left) finish();
        };
      try {
        const names = ['room_state', 'room_timeline'].filter((name) => db.objectStoreNames.contains(name));
        tx = db.transaction(names, 'readonly');
        // A failure here only means less proof. It must not reach Reddit's handlers, which close its database.
        tx.onabort = tx.onerror = (event) => {
          event.stopPropagation();
          finish();
        };
        const read = (
          source: IDBObjectStore | IDBIndex,
          range: IDBValidKey | IDBKeyRange | undefined,
          accept: (key: unknown[]) => boolean
        ) => {
          left++;
          const request = source.getAllKeys(range);
          request.onsuccess = () => {
            for (const key of request.result)
              if (Array.isArray(key) && accept(key)) found.add(key[0] as string);
            done();
          };
          request.onerror = (event) => {
            event.preventDefault();
            event.stopPropagation();
            done();
          };
        };
        if (names.includes('room_state'))
          read(
            tx.objectStore('room_state'),
            undefined,
            (key) => key[1] === 'm.room.member' && key[2] === owner
          );
        const timeline = tx.objectStore('room_timeline');
        if ([...timeline.indexNames].includes('room_timeline@sender_id'))
          read(timeline.index('room_timeline@sender_id'), IDBKeyRange.only(owner), () => true);
        if (!left) finish();
      } catch {
        finish();
      }
    });
  }
  async function importNativeHistory(ctx: BridgeContext, job: BridgeJob) {
    // Read the verified native schema directly. Reddit's high-level loader
    // races network; its degradable store wrapper can clear DB on failure.
    // An open native database already supports a consistent readonly snapshot.
    // Its startup/network sync may remain pending; it must not gate cache reads.
    check(job);
    const db = ctx.client.store?.backend?.db;
    if (db?.name !== 'reddit-chat-store' || !db.objectStoreNames?.contains('room_timeline'))
      return { available: false, retryable: true, imported: 0 };
    let lastKey: IDBValidKey | undefined,
      imported = 0,
      scanned = 0,
      malformed = false,
      held = 0;
    const guard = () => {
      check(job);
      if (ctx.client.store?.backend?.db !== db)
        throw problem(
          'Reddit’s local cache connection changed. Saved messages remain available; try Refresh.'
        );
    };
    for (const id of await roomsNamingOwner(db, ctx.client.getUserId()))
      RCSChatOwnership!.confirm(ctx.client, id);
    while (true) {
      guard();
      type HistoryChunk =
        | {
            rows: Array<{ room_id?: string; content?: MatrixRawEvent }>;
            key: IDBValidKey | undefined;
            finished: boolean;
            unavailable?: false;
          }
        | { unavailable: true; rows?: never; key?: never; finished?: never };
      const chunk = await new Promise<HistoryChunk>((resolve, reject) => {
        let transaction: IDBTransaction | undefined;
        const rows: Array<{ room_id?: string; content?: MatrixRawEvent }> = [];
        let key: IDBValidKey | undefined,
          finished = false;
        const timeout = setTimeout(() => {
          try {
            transaction?.abort();
          } catch {}
          reject(problem('Reading Reddit’s local cache timed out. Saved messages remain available.'));
        }, 10000);
        try {
          transaction = db.transaction('room_timeline', 'readonly');
          // Reddit closes its entire backend when a transaction abort bubbles
          // to db.onabort. Our readonly cancellations/errors belong to this
          // importer only; never tear down the authenticated native store.
          transaction.onabort = (event) => {
            event.stopPropagation();
            clearTimeout(timeout);
            reject(transaction!.error || problem('Reddit’s local cache read was interrupted.'));
          };
          transaction.onerror = (event) => {
            event.stopPropagation();
            clearTimeout(timeout);
            reject(transaction!.error || problem('Reddit’s local cache could not be read.'));
          };
          const store = transaction.objectStore('room_timeline');
          if (JSON.stringify(store.keyPath) !== JSON.stringify(['room_id', 'scope', 'parent_id', 'seq_id'])) {
            clearTimeout(timeout);
            resolve({ unavailable: true });
            return;
          }
          const request = store.openCursor(
            lastKey === undefined ? undefined : IDBKeyRange.lowerBound(lastKey, true)
          );
          request.onsuccess = () => {
            try {
              guard();
              const cursor = request.result;
              if (!cursor) {
                finished = true;
                return;
              }
              rows.push(cursor.value);
              key = cursor.primaryKey;
              if (rows.length < 200) cursor.continue();
            } catch (error) {
              reject(error);
              transaction!.abort();
            }
          };
          request.onerror = () => {
            clearTimeout(timeout);
            reject(request.error);
          };
          transaction.oncomplete = () => {
            clearTimeout(timeout);
            resolve({ rows, key, finished });
          };
        } catch (error) {
          clearTimeout(timeout);
          reject(
            (error as Error)?.name === 'InvalidStateError'
              ? problem(
                  'Reddit’s local cache connection closed. Saved messages remain available; try Refresh after Reddit reconnects.'
                )
              : error
          );
        }
      });
      guard();
      if (chunk.unavailable) return { available: false, imported };
      const rooms = new Map<string, CompactBatchItem[]>();
      for (const row of chunk.rows) {
        scanned++;
        if (typeof row?.room_id !== 'string' || !row.content || typeof row.content !== 'object') {
          malformed = true;
          continue;
        }
        if (!['m.room.message', 'm.sticker', 'm.room.redaction'].includes(row.content.type)) continue;
        if (typeof row.content.event_id === 'string' && row.content.event_id.startsWith('~')) continue;
        const event = compactCacheEvent(row.content, row.room_id, ctx.client);
        if (!event) {
          malformed = true;
          continue;
        }
        if (!owned(ctx, event.room_id, [row.content])) {
          held++;
          continue;
        }
        if (!rooms.has(event.room_id)) rooms.set(event.room_id, []);
        rooms.get(event.room_id)!.push({ saved: event, signature: JSON.stringify(event) });
        imported++;
      }
      for (const [roomId, events] of rooms) publishCacheBatch(ctx, roomId, events, 'native-indexeddb');
      if (job.request!.awaitCache === true) await flushNativeCache(job as { owner: string }, guard);
      guard();
      emit(job.request!, {
        progress: { loaded: imported, scanned, label: 'Saving messages already cached by Reddit…' }
      });
      if (chunk.finished) {
        if (held && nativeCapture) {
          nativeCapture.importHeld = true;
          checkHeldRooms(nativeCapture);
        }
        return { available: !malformed, imported, ...(held ? { held } : {}) };
      }
      lastKey = chunk.key;
      // End each readonly transaction before yielding or extension storage work.
      await delay(0);
    }
  }
  function projectHistory(room: HistoryRoomState, ctx: BridgeContext, ids?: string[] | null) {
    return histories.project(
      room,
      (id) => historyIdentity(ctx, id),
      ids,
      (content, type) => previewMetadata(content as MatrixEventContent, type, ctx.client)
    );
  }
  function historyIdentity(
    ctx: BridgeContext,
    id: string
  ): RCSHistoryPerson & {
    name: string;
    avatar: string;
    aliases: string[];
    historical: boolean;
    unavailable: boolean;
    accountState: string;
    self: boolean;
  } {
    const person = resolvedIdentity(id, profileCache(ctx).get(id), ctx) as ReturnType<
      typeof resolvedIdentity
    > & { self?: boolean };
    const rendered = renderedIdentityCaches.get(ctx.client.getUserId())?.get(id);
    person.self = id === ctx.client.getUserId();
    if (person.self) {
      person.name = 'You';
      person.historical = false;
      person.unavailable = false;
    } else if (!retainedUsername(person.name, true)) {
      const native = ctx.client.getUser?.(id),
        name =
          rendered?.name || retainedUsername(native?.rawDisplayName) || retainedUsername(native?.displayName);
      if (name) {
        person.name = name;
        if (person.unavailable) person.historical = true;
      } else person.name = person.name || id;
    }
    if (!person.avatar)
      person.avatar = rendered?.avatar || safeImage(ctx.client.getUser?.(id)?.avatarUrl, ctx.client);
    return person as ReturnType<typeof resolvedIdentity> & { self: boolean };
  }
  function publishIdentityChanges(ctx: BridgeContext, ids: Set<string>) {
    if (!ids.size) return;
    const owner = ctx.client.getUserId();
    publishCache(ctx, undefined, [], 'identity', undefined, ids);
    for (const room of histories.rooms.values() as IterableIterator<HistoryRoomState>)
      if (room.owner === owner) {
        const changed = [...room.events.values()]
          .filter((event) => ids.has(event.sender))
          .map((event) => event.event_id);
        if (changed.length)
          document.dispatchEvent(
            new CustomEvent('rcs-history-changed', {
              detail: JSON.stringify({
                owner,
                roomId: room.roomId,
                identityOnly: true,
                records: projectHistory(room, ctx, changed),
                redacted: [...room.removed],
                complete: room.complete
              })
            })
          );
      }
  }
  function rememberRenderedIdentities(ctx: BridgeContext) {
    // Reddit's painted author rows already contain SVG/image avatar URLs. Read
    // these locally; getRedditUser can itself fetch when its native cache misses.
    const owner = ctx.client.getUserId();
    if (!renderedIdentityCaches.has(owner)) renderedIdentityCaches.set(owner, new Map());
    const cache = renderedIdentityCaches.get(owner)!,
      changed = new Set<string>();
    for (const host of (ctx.all?.('rs-timeline-event') || []) as RsHostElement[]) {
      const id =
        (host.event as MatrixEventWrapper | undefined)?.getSender?.() ||
        (host.event as MatrixEventWrapper | undefined)?.event?.sender;
      if (!id) continue;
      const shown =
        (host.event as MatrixEventWrapper | undefined)?.getRoomId?.() ||
        (host.event as MatrixEventWrapper | undefined)?.event?.room_id ||
        (host.event as MatrixEventWrapper | undefined)?.room_id;
      if (shown && !owned(ctx, shown)) continue;
      const roots = descendants(host),
        find = (selector: string) => roots.flatMap((root) => [...root.querySelectorAll(selector)])[0];
      const nameNode = find('.user-name'),
        name = retainedUsername(
          nameNode &&
            [...nameNode.childNodes]
              .filter((node) => !(node as Element).hasAttribute?.('data-rcs-ui'))
              .map((node) => node.textContent)
              .join('')
              .trim()
        );
      const image = find('.user-avatar img,.user-avatar image'),
        avatar = safeImage(
          image?.getAttribute('src') || image?.getAttribute('href') || image?.getAttribute('xlink:href'),
          ctx.client
        );
      const previous = cache.get(id);
      if (name || avatar) {
        const next = { name: name || previous?.name || '', avatar: avatar || previous?.avatar || '' };
        cache.set(id, next);
        if (next.name !== previous?.name || next.avatar !== previous?.avatar) changed.add(id);
      }
    }
    publishIdentityChanges(ctx, changed);
  }
  function nativeHistoryEvent(value: MatrixEventLike, roomId?: string) {
    const event = (value as MatrixEventWrapper)?.event || (value as MatrixRawEvent);
    const id = event?.room_id || (value as MatrixEventWrapper)?.getRoomId?.() || roomId;
    if (
      !id ||
      typeof event?.event_id !== 'string' ||
      !event.event_id ||
      event.event_id.startsWith('~') ||
      !watchedClient
    )
      return;
    const type = event.type;
    const isMessage = type === 'm.room.message' || type === 'm.sticker' || type === 'm.room.redaction';
    const isMember = type === 'm.room.member';
    const owner = watchedClient.getUserId();
    if (owner !== watchedOwner) return;
    const freshEntry = backfillFreshnessAt.get(owner);
    let interested = false;
    for (const job of running.values()) {
      if (!job.cancelled && job.request?.method === 'history' && job.request.roomId === id) {
        interested = true;
        break;
      }
    }
    const room = histories.get(owner, id, interested) as HistoryRoomState | undefined;
    if (!isMessage && !isMember && !room && !freshEntry) return;
    const raw: MatrixRawEvent = event.room_id === id ? event : { ...event, room_id: id };
    const ctx: BridgeContext = { client: watchedClient };
    if (!owned(ctx, id, [raw])) {
      checkHeldRooms(nativeCapture);
      return;
    }
    if (isMember) {
      rememberMembers([raw], ctx);
      publishIdentityChanges(ctx, new Set([raw.state_key!]));
      signalDirectory('RoomState.events', { roomId: id, event: raw });
    }
    const changed = room ? histories.accept(room, raw) : [];
    const dirty = room?.dirtyThreads.size! > 0 || raw.unsigned?.['m.relations']?.['m.thread']?.count! > 0;
    if (freshEntry && id) {
      const prev = freshEntry.rooms.get(id),
        seqVal = sequence(raw),
        prevSeq = seqNumOf(prev?.lastSeq);
      const nextTs = Math.max(
        prev?.timestamp || 0,
        Number.isFinite(raw.origin_server_ts) ? raw.origin_server_ts! : 0
      );
      const nextSeq =
        seqVal !== null && (prevSeq === null || seqVal > prevSeq) ? String(raw.seq_id) : prev?.lastSeq || '';
      if (!prev || nextTs > prev.timestamp || nextSeq !== prev.lastSeq) {
        freshEntry.rooms.set(id, {
          roomId: id,
          lastSeq: nextSeq,
          membership: prev?.membership || 'join',
          timestamp: nextTs
        });
      }
    }
    if (isMessage || dirty)
      publishCache(
        ctx,
        id,
        isMessage ? [raw] : [],
        'native',
        dirty ? { complete: false, dateComplete: false } : undefined
      );
    if (!room) return;
    document.dispatchEvent(
      new CustomEvent('rcs-history-changed', {
        detail: JSON.stringify({
          owner,
          roomId: room.roomId,
          records: projectHistory(room, ctx, changed),
          redacted: [...room.removed],
          complete: room.complete,
          dateInvalidated: room.dirtyThreads.size > 0
        })
      })
    );
  }
  function signalDirectory(type: string, ...values: unknown[]) {
    for (const value of values) {
      type SignalVal = MatrixEventWrapper & { roomId?: string; room_id?: string; name?: string };
      const id =
        (value as SignalVal | undefined)?.getRoomId?.() ||
        (value as SignalVal | undefined)?.roomId ||
        (value as SignalVal | undefined)?.room_id ||
        (value as SignalVal | undefined)?.event?.room_id;
      if (id) {
        changedRooms.add(id);
        metadataVersion++;
      }
      const raw = (value as SignalVal | undefined)?.event || (value as MatrixRawEvent | undefined);
      if (
        raw?.type === 'm.room.member' &&
        watchedClient &&
        (!id || owned({ client: watchedClient }, id, [raw]))
      ) {
        const ctx: BridgeContext = { client: watchedClient },
          saved = profileCache(ctx).get(raw.state_key!);
        if (id && saved && (raw.origin_server_ts || 0) > (saved.verifiedAt || 0)) profileChangedRooms.add(id);
        rememberMembers([raw], ctx);
      }
      if (
        id &&
        type === 'Room.name' &&
        ['[deleted]', 'Someone'].includes((value as SignalVal | undefined)?.name!) &&
        knownConversations.get(id)?.type === 'direct'
      )
        profileChangedRooms.add(id);
    }
    clearTimeout(watchTimer);
    watchTimer = setTimeout(() => {
      if (!watchedClient || watchedClient.getUserId() !== watchedOwner) return;
      const ctx: BridgeContext = { client: watchedClient };
      const value = directoryContext(ctx);
      const signature = JSON.stringify(value);
      if (signature === watchedSignature) return;
      watchedSignature = signature;
      document.dispatchEvent(new CustomEvent('rcs-directory-changed', { detail: signature }));
    }, 350);
  }
  document.addEventListener('rcs-traffic-response', (event) => {
    let value: TrafficResponse;
    try {
      value = JSON.parse(event.detail);
    } catch {
      return;
    }
    const waiter = trafficWaiters.get(value?.id!);
    if (!waiter) return;
    trafficWaiters.delete(value.id!);
    clearTimeout(waiter.timer);
    // A permit granted after this page stopped waiting would hold its slot until it expired: hand it back.
    if (waiter.late) {
      if (value.ok && value.token)
        traffic('traffic-release', { owner: waiter.owner }, { token: value.token }).catch(() => {});
      return;
    }
    value.ok
      ? waiter.resolve!(value)
      : waiter.reject!(problem('Request coordination unavailable. Please retry.'));
  });
  function traffic(
    action: string,
    job: { owner?: string },
    parameters: Record<string, unknown> = {}
  ): Promise<TrafficResponse> {
    const id = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (action === 'traffic-acquire') {
          // Keep listening a while for a late grant, so it can be released.
          trafficWaiters.set(id, {
            late: true,
            owner: job.owner,
            timer: setTimeout(() => trafficWaiters.delete(id), 130000)
          });
        } else trafficWaiters.delete(id);
        reject(problem('Request coordination timed out. Please retry.'));
      }, Number(window.__rcsTrafficTimeoutMs) || 10000);
      trafficWaiters.set(id, { resolve, reject, timer });
      document.dispatchEvent(
        new CustomEvent('rcs-traffic-request', {
          detail: JSON.stringify({ id, action, owner: job.owner, ...parameters })
        })
      );
    });
  }
  async function waitUntil(until: number, job: BridgeJob, label = 'Waiting for Reddit’s request limit…') {
    let notified = 0;
    while (Date.now() < until) {
      check(job);
      if (Date.now() - notified > 10000) {
        if (job.request) emit(job.request, { progress: { label, loaded: job.loaded || 0 } });
        notified = Date.now();
      }
      await delay(Math.min(250, until - Date.now()));
    }
    check(job);
  }
  async function coordinatedRead<T>(operation: () => Promise<T>, job: BridgeJob): Promise<T> {
    check(job);
    if (job.optional && (localCooldowns.get(job.owner!) || 0) > Date.now())
      throw problem('Sender details are unavailable for now.');
    await waitUntil(localCooldowns.get(job.owner!) || 0, job);
    let claim = await traffic('traffic-acquire', job, { priority: job.priority });
    if (job.optional && claim.busy) throw problem('Sender details are unavailable for now.');
    while (claim.busy) {
      await waitUntil(
        Date.now() + claim.waitMs!,
        job,
        claim.cooldown ? 'Waiting for Reddit’s request limit…' : 'Waiting for another search request…'
      );
      claim = await traffic('traffic-acquire', job, { priority: job.priority });
    }
    let renewal: ReturnType<typeof setInterval> | undefined,
      guard: ReturnType<typeof setInterval> | undefined,
      deadline: ReturnType<typeof setTimeout> | undefined;
    if (claim.token)
      renewal = setInterval(
        () => traffic('traffic-renew', job, { token: claim.token }).catch(() => {}),
        20000
      );
    try {
      check(job);
      const interrupted = new Promise<never>((_, reject) => {
        guard = setInterval(() => {
          try {
            check(job);
          } catch (error) {
            reject(error);
          }
        }, 50);
        deadline = setTimeout(
          () => reject(problem('Reddit stopped responding. Saved results are kept; try again.')),
          job.timeoutMs || 60000
        );
      });
      return await Promise.race([operation(), interrupted]);
    } finally {
      clearInterval(guard);
      clearTimeout(deadline);
      clearInterval(renewal);
      if (claim.token) await traffic('traffic-release', job, { token: claim.token }).catch(() => {});
    }
  }
  function headshotOf(value: string) {
    try {
      const url = new URL(value);
      if (
        url.hostname === 'i.redd.it' &&
        /^\/snoovatar\/avatars\/[0-9a-z_-]+\.png$/i.test(url.pathname) &&
        !/-headshot\.png$/i.test(url.pathname)
      ) {
        url.pathname = url.pathname.replace(/\.png$/i, '-headshot.png');
        url.search = '';
        return url.href;
      }
    } catch {}
    return value;
  }
  function safeImage(value: string | null | undefined, client: MatrixClient) {
    if (!value) return '';
    if (value.startsWith('mxc://')) value = client.mxcUrlToHttp?.(value, 64, 64, 'crop') || '';
    try {
      const url = new URL(value, location.href);
      return url.protocol === 'https:' ? headshotOf(url.href) : '';
    } catch {
      return '';
    }
  }
  function listOf<T>(value: T[] | { events?: T[] } | null | undefined): T[] {
    return Array.isArray(value) ? value : value?.events || [];
  }
  function profileId(matrixId: string) {
    return /^@(t2_[^:]+):/.exec(matrixId)?.[1];
  }
  function identityCache(ctx: BridgeContext) {
    const owner = ctx.client.getUserId();
    if (!identityCaches.has(owner)) identityCaches.set(owner, new Map());
    return identityCaches.get(owner)!;
  }
  function retainedUsername(value: unknown, explicit = false) {
    if (typeof value !== 'string') return '';
    const name = value.replace(/^u\//i, '').trim();
    if (!/^[A-Za-z0-9_-]{3,20}$/.test(name)) return '';
    if (!explicit && /^t2_/.test(name)) return '';
    return name;
  }
  function rememberMembers(events: RawStateEvent[], ctx: BridgeContext) {
    const cache = identityCache(ctx);
    for (const event of events) {
      if (
        event.type !== 'm.room.member' ||
        typeof event.state_key !== 'string' ||
        !/^@[^:]+:[^\s]+$/.test(event.state_key)
      )
        continue;
      // Profile relations describe the event sender. For membership changes by
      // another person, only content.displayname is bound to the state_key.
      const profile =
        !event.sender || event.sender === event.state_key
          ? event.unsigned?.['m.relations']?.['com.reddit.profile']
          : null;
      const name = retainedUsername(profile?.username, true) || retainedUsername(event.content?.displayname);
      if (!name) continue;
      const previous = cache.get(event.state_key);
      const time = event.origin_server_ts || 0;
      const avatar = safeImage(profile?.icon_url || event.content?.avatar_url, ctx.client);
      const aliases = [...new Set([...(previous?.aliases || []), name])];
      if (!previous || time >= previous.time)
        cache.set(event.state_key, { name, avatar: avatar || previous?.avatar || '', aliases, time });
      else cache.set(event.state_key, { ...previous, aliases });
    }
  }
  function resolvedIdentity(id: string | undefined, person: ProfileEntry | undefined, ctx: BridgeContext) {
    const retained = identityCache(ctx).get(id!);
    const live = person && !person.deleted && retainedUsername(person.name, true);
    const name = live || retained?.name || person?.name || '';
    const historical = !live && !!retained?.name;
    return {
      name,
      avatar: historical ? retained.avatar || person?.avatar || '' : person?.avatar || retained?.avatar || '',
      aliases: [...new Set([...(person?.aliases || []), ...(retained?.aliases || [])])],
      historical,
      unavailable: Boolean(person?.deleted),
      accountState: person?.deleted ? person.accountState || '' : ''
    };
  }
  function profileCache(ctx: BridgeContext) {
    const owner = ctx.client.getUserId();
    if (!profileCaches.has(owner)) profileCaches.set(owner, new Map());
    return profileCaches.get(owner)!;
  }
  async function profiles(
    ids: string[],
    ctx: BridgeContext,
    job: BridgeJob,
    {
      refresh = false,
      readNative = false,
      onBatch,
      optional = false
    }: {
      refresh?: boolean;
      readNative?: boolean | Set<string>;
      onBatch?: (entries: Map<string, ProfileEntry>) => void;
      optional?: boolean;
    } = {}
  ) {
    const cache = profileCache(ctx),
      entries = new Map<string, ProfileEntry>(),
      missing: string[] = [];
    for (const matrixId of [...new Set(ids)].filter(
      (id) => id && (!optional || id !== ctx.client.getUserId())
    )) {
      const saved = cache.get(matrixId);
      const observed = readNative instanceof Set ? readNative.has(matrixId) : readNative;
      if (
        saved &&
        ((saved.retryAfter > Date.now() && !refresh && !observed) ||
          (!observed && !saved.pending && (!refresh || Date.now() - (saved.verifiedAt || 0) < 86400000)))
      )
        entries.set(matrixId, saved);
      else missing.push(matrixId);
    }
    if (missing.some(profileId) && !ctx.users?.getRedditUserById) {
      if (optional) return entries;
      for (let attempt = 0; attempt < 120 && !ctx.users?.getRedditUserById; attempt++) {
        check(job);
        if (job.request && attempt % 40 === 0)
          emit(job.request, {
            progress: { loaded: entries.size, label: 'Waiting for Reddit’s profile data…' }
          });
        await delay(250);
        ctx.users = context().users;
      }
      if (!ctx.users?.getRedditUserById)
        throw problem('Reddit profiles are still connecting. Try search again in a moment.');
    }
    const metadataDeadline = optional ? Date.now() + 2000 : Infinity;
    // One native-sized batch at a time; never fan out thousands of profile reads.
    for (let start = 0; start < missing.length; start += 200) {
      if (optional && Date.now() >= metadataDeadline) return entries;
      check(job);
      const batch = missing.slice(start, start + 200);
      const metadataJob: BridgeJob = optional
        ? {
            binding: job.binding,
            owner: job.owner,
            priority: job.priority,
            timeoutMs: Math.max(1, metadataDeadline - Date.now()),
            optional: true,
            get cancelled() {
              return job.cancelled;
            }
          }
        : job;
      let results: PromiseSettledResult<import('./page-bridge/types').RedditUserProfile | null | undefined>[];
      try {
        results = await retryRead(async () => {
          const values = await Promise.allSettled(
            batch.map((matrixId) => {
              const id = profileId(matrixId);
              return id && ctx.users?.getRedditUserById ? ctx.users.getRedditUserById(id) : null;
            })
          );
          const limited = values.find(
            (value) =>
              value.status === 'rejected' &&
              ((value.reason as BridgeProblemError)?.httpStatus === 429 ||
                (value.reason as BridgeProblemError)?.errcode === 'M_LIMIT_EXCEEDED')
          );
          if (limited) throw (limited as PromiseRejectedResult).reason;
          return values;
        }, metadataJob);
      } catch (error) {
        if (!optional || (error as Error).name === 'AbortError') throw error;
        return entries;
      }
      for (let i = 0; i < batch.length; i++) {
        const matrixId = batch[i],
          result = results[i];
        const profile = result.status === 'fulfilled' ? result.value : null;
        const native = ctx.client.getUser?.(matrixId);
        const nativeName = retainedUsername(native?.rawDisplayName || native?.displayName);
        const name = profile?.isDeleted
          ? '[deleted]'
          : profile?.name || profile?.displayName || nativeName || '';
        const person: ProfileEntry = {
          name,
          deleted: Boolean(profile?.isDeleted),
          availabilityKnown: Boolean(profile),
          aliases: profile?.isDeleted
            ? []
            : ([profile?.displayName, profile?.name, profile?.prefixedName, nativeName].filter(
                (value) => typeof value === 'string' && value
              ) as string[]),
          avatar: safeImage(
            profile?.avatar?.src || profile?.snoovatarIcon?.src || native?.avatarUrl,
            ctx.client
          ),
          verifiedAt: profile ? Date.now() : 0,
          pending: !name || (!profile && !nativeName),
          retryAfter: profile && name ? 0 : Date.now() + 900000,
          provenance: profile ? 'native-profile' : 'native-member'
        };
        // Reddit's profile cannot tell a deleted account from a suspended one; keep what the hover card said.
        const before = cache.get(matrixId);
        if (person.deleted && before)
          Object.assign(person, {
            accountState: before.accountState || '',
            accountStateCheckedAt: before.accountStateCheckedAt || 0
          });
        cache.set(matrixId, person);
        entries.set(matrixId, person);
      }
      publishIdentityChanges(ctx, new Set(batch));
      if (job.request && !optional)
        emit(job.request, { progress: { loaded: entries.size, label: 'Resolving missing usernames…' } });
      onBatch?.(entries);
    }
    check(job);
    return entries;
  }
  function identityRecord(id: string, person: ProfileEntry | undefined, ctx: BridgeContext) {
    const resolved = resolvedIdentity(id, person, ctx),
      retained = identityCache(ctx).get(id);
    return {
      id,
      name: resolved.name,
      avatar: resolved.avatar,
      aliases: resolved.aliases,
      historicalName: resolved.historical,
      accountUnavailable: resolved.unavailable,
      availabilityKnown: Boolean(person?.availabilityKnown),
      verifiedAt: person?.verifiedAt || 0,
      observedAt: retained?.time || 0,
      provenance: resolved.historical ? 'retained-member' : person?.provenance || '',
      recoveryCheckedAt: retained?.recoveryCheckedAt || 0,
      recoveryStatus: retained?.recoveryStatus || '',
      profileRetryAt: person?.retryAfter || 0,
      pending: !resolved.name || Boolean(person?.pending),
      accountState: resolved.accountState,
      accountStateCheckedAt: person?.deleted ? person.accountStateCheckedAt || 0 : 0
    };
  }
  function primeCache(ctx: BridgeContext, request: BridgeRequest) {
    const owner = ctx.client.getUserId();
    if (request.owner !== owner || !Array.isArray(request.records))
      throw problem('Reddit account changed. Please retry.');
    if (knownOwner !== owner) {
      knownConversations.clear();
      knownRoomStates.clear();
      histories.clear();
      knownOwner = owner;
    }
    for (const record of request.records)
      if (typeof record?.id === 'string' && record.id.length <= 1000 && Array.isArray(record.participantIds))
        knownConversations.set(record.id, {
          ...record,
          participantIds: record.participantIds.filter((id) => typeof id === 'string' && id.length <= 1000)
        });
    for (const raw of request.identities || []) {
      if (typeof raw?.id !== 'string' || !/^@[^:\s]+:[^\s]+$/.test(raw.id) || raw.id === owner) continue;
      profileCache(ctx).set(raw.id, {
        name: raw.name || '',
        avatar: raw.avatar || '',
        aliases: raw.aliases || [],
        deleted: Boolean(raw.accountUnavailable),
        availabilityKnown: Boolean(raw.availabilityKnown),
        verifiedAt: raw.verifiedAt || 0,
        provenance: raw.provenance || 'saved-directory',
        pending: Boolean(raw.pending || !raw.availabilityKnown),
        retryAfter: raw.profileRetryAt || 0,
        accountState:
          raw.accountUnavailable && ['deleted', 'banned'].includes(raw.accountState!)
            ? raw.accountState!
            : '',
        accountStateCheckedAt: Number.isFinite(raw.accountStateCheckedAt) ? raw.accountStateCheckedAt! : 0
      });
      // Reddit scrubs member names once an account is deleted, so a real username saved while the
      // account was alive is the only copy left. Seed it as the retained identity, keeping its avatar,
      // unless a newer retained entry (for example from a member event) already exists.
      const name = retainedUsername(raw.name, true),
        real = name && !['Someone', 'Unknown'].includes(name);
      if (raw.historicalName || raw.provenance === 'retained-member' || real) {
        const time = raw.observedAt || raw.verifiedAt || 0,
          previous = identityCache(ctx).get(raw.id);
        if (!previous?.name || time >= previous.time)
          identityCache(ctx).set(raw.id, {
            name: raw.name || '',
            avatar: raw.avatar || previous?.avatar || '',
            aliases: [...new Set([...(raw.aliases || []), ...(previous?.aliases || [])])],
            time,
            recoveryCheckedAt: raw.recoveryCheckedAt || previous?.recoveryCheckedAt || 0,
            recoveryStatus: raw.recoveryStatus || previous?.recoveryStatus || ''
          });
      }
    }
    if (request.ackMetadataVersion === metadataVersion) {
      changedRooms.clear();
      profileChangedRooms.clear();
      watchedSignature = JSON.stringify(directoryContext(ctx));
    }
    publishIdentityChanges(ctx, new Set((request.identities || []).map((person) => person.id)));
    return { owner };
  }
  // Reddit's chat profile reports isDeleted for deleted and suspended accounts alike. Its public hover card
  // tells them apart, but only people the user can actually see are looked up, once each, one request at a time.
  const classifier = {
    wanted: new Map<string, string[]>(),
    running: false,
    nextAt: 0,
    pausedUntil: 0,
    strikes: 0
  };
  const classifyGapMs = 2500,
    classifyRetryMs = 86400000,
    classifyNoAnswerMs = 3600000,
    classifyLimitMs = 3600000,
    classifyTransientMs = 600000;
  function classifyHoverCard(html: string) {
    let doc: Document;
    try {
      doc = new DOMParser().parseFromString(html, 'text/html');
    } catch {
      return '';
    }
    if (doc.querySelector('[avatar] img, img[src*="profileIcon"]')) return 'live';
    const text = (doc.body?.textContent || '').toLowerCase();
    return /\bsuspended\b/.test(text) ? 'banned' : /\bdeleted\b/.test(text) ? 'deleted' : '';
  }
  // The retained username to look up, or '' when this person needs no request (no name, live, or already known).
  function classifiableName(ctx: BridgeContext, id: string) {
    const person = profileCache(ctx).get(id);
    // A check that produced no answer (including ones lost before 0.22.0) is retried after an hour.
    if (
      !person?.deleted ||
      person.accountState ||
      Date.now() - (person.accountStateCheckedAt || 0) < classifyNoAnswerMs
    )
      return '';
    const resolved = resolvedIdentity(id, person, ctx);
    return resolved.unavailable && resolved.historical ? retainedUsername(resolved.name) : '';
  }
  function queueClassification(ctx: BridgeContext, request: BridgeRequest) {
    const owner = ctx.client.getUserId();
    if (
      request.owner !== owner ||
      !Array.isArray(request.ids) ||
      request.ids.length > 200 ||
      request.ids.some((id) => typeof id !== 'string' || id.length > 1000)
    )
      throw problem('Reddit account changed. Please retry.');
    classifier.wanted.set(String(request.source || '').slice(0, 20), request.ids);
    pumpClassifier();
    return { owner };
  }
  async function pumpClassifier() {
    if (classifier.running) return;
    classifier.running = true;
    try {
      while (watchedClient) {
        const ctx: BridgeContext = { client: watchedClient },
          owner = watchedOwner;
        if (watchedClient.getUserId() !== owner) break;
        let id = '',
          name = '';
        for (const ids of classifier.wanted.values())
          for (const candidate of ids) if (!id && (name = classifiableName(ctx, candidate))) id = candidate;
        if (!id) break;
        const wait = Math.max(classifier.nextAt, classifier.pausedUntil) - Date.now();
        if (wait > 0) {
          await delay(Math.min(wait, 60000));
          continue;
        }
        classifier.nextAt = Date.now() + classifyGapMs;
        const outcome = await requestHoverCard(name);
        if (watchedClient !== ctx.client || watchedOwner !== owner) break;
        if (outcome.limited) {
          classifier.strikes++;
          classifier.pausedUntil =
            Date.now() + Math.min(classifyLimitMs, Math.max(outcome.wait!, 30000 * 2 ** classifier.strikes));
          if (classifier.strikes >= 4) {
            classifier.wanted.clear();
            break;
          }
          continue;
        }
        classifier.strikes = 0;
        const cache = profileCache(ctx),
          person = cache.get(id);
        if (!person) continue;
        // Transient failures are not saved: try this person again in about ten minutes.
        if (outcome.transient) {
          cache.set(id, {
            ...person,
            accountStateCheckedAt: Date.now() - classifyNoAnswerMs + classifyTransientMs
          });
          continue;
        }
        // A definite answer is kept for good. Anything else is only a note that today's attempt is spent.
        const state = outcome.state === 'deleted' || outcome.state === 'banned' ? outcome.state : '',
          checked = Date.now();
        cache.set(id, { ...person, accountState: state, accountStateCheckedAt: checked });
        document.dispatchEvent(
          new CustomEvent('rcs-account-state', {
            detail: JSON.stringify({
              owner,
              states: [{ id, accountState: state, accountStateCheckedAt: checked }]
            })
          })
        );
      }
    } catch {
      /* A classification must never disturb Reddit's own chat. */
    } finally {
      classifier.running = false;
    }
  }
  async function requestHoverCard(name: string) {
    const controller = new AbortController(),
      timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(
        'https://www.reddit.com/svc/shreddit/user-hover-card/' + encodeURIComponent(name),
        {
          method: 'GET',
          headers: { Accept: 'text/vnd.reddit.partial+html, text/html;q=0.9' },
          credentials: 'omit',
          redirect: 'error',
          cache: 'no-store',
          referrerPolicy: 'no-referrer',
          signal: controller.signal
        }
      );
      if (response.status === 429) {
        const hint = response.headers?.get?.('Retry-After'),
          seconds = Number(hint),
          date = Date.parse(hint || '');
        return {
          limited: true,
          wait:
            Number.isFinite(seconds) && hint?.trim()
              ? seconds * 1000
              : Number.isFinite(date)
                ? Math.max(0, date - Date.now())
                : 0
        };
      }
      // Only a real answer is recorded; a refusal or network failure is retried later.
      if (!response.ok) return { state: '', transient: true };
      const html = await response.text();
      return { state: html.length > 300000 ? '' : classifyHoverCard(html) };
    } catch {
      return { state: '', transient: true };
    } finally {
      clearTimeout(timer);
    }
  }
  function nativeBindings(ctx: BridgeContext, request: BridgeRequest) {
    RCSNativeIdentities!.update(
      ctx as unknown as Parameters<NonNullable<typeof RCSNativeIdentities>['update']>[0],
      request as Parameters<NonNullable<typeof RCSNativeIdentities>['update']>[1]
    );
    const attribute = (element: Element, key: string, value: string | null | undefined) => {
      if (value && element.getAttribute(key) !== value) element.setAttribute(key, value);
      else if (!value) element.removeAttribute(key);
    };
    const rows = ctx.rsHosts
      ? ctx.rsHosts.filter(
          (el) => el.localName === 'rs-rooms-nav-room' || el.localName === 'rs-room-list-item'
        )
      : (ctx.all!('rs-rooms-nav-room, rs-room-list-item') as RsHostElement[]);
    for (const row of rows) {
      attribute(
        row,
        'data-rcs-room-id',
        row.room?.roomId || row.roomId || row.getAttribute('room-id') || row.getAttribute('room')
      );
    }
    const rooms = ctx.rsHosts
      ? ctx.rsHosts.filter((el) => el.localName === 'rs-room')
      : (ctx.all!('rs-room') as RsHostElement[]);
    for (const room of rooms) {
      attribute(
        room,
        'data-rcs-room-id',
        room.roomId ||
          room.roomController?.roomId ||
          room.getAttribute('room-id') ||
          room.getAttribute('room')
      );
      if (!ctx.rsHosts) {
        for (const event of descendants(room).flatMap((root) => [
          ...root.querySelectorAll('rs-timeline-event')
        ]) as RsHostElement[]) {
          stampNativeEvent(event, ctx.client);
        }
      }
    }
    if (ctx.rsHosts) {
      for (const event of ctx.rsHosts)
        if (event.localName === 'rs-timeline-event') stampNativeEvent(event, ctx.client);
    }
    return { owner: ctx.client.getUserId() };
  }
  async function retryRead<T>(operation: () => Promise<T>, job: BridgeJob): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      check(job);
      try {
        return await coordinatedRead(operation, job);
      } catch (error) {
        const status =
          (error as BridgeProblemError).httpStatus ||
          (error as BridgeProblemError).status ||
          (error as BridgeProblemError).response?.status;
        const limited = status === 429 || (error as BridgeProblemError).errcode === 'M_LIMIT_EXCEEDED';
        if (!(limited || status! >= 500 || (error as Error).name === 'ConnectionError')) throw error;
        const headers =
          (error as BridgeProblemError).headers ||
          (error as BridgeProblemError).httpHeaders ||
          (error as BridgeProblemError).response?.headers;
        const retryAfter =
          headers?.get?.('Retry-After') || headers?.['retry-after'] || headers?.['Retry-After'];
        const headerDelay =
          retryAfter === undefined
            ? 0
            : Number.isFinite(Number(retryAfter))
              ? Number(retryAfter) * 1000
              : Math.max(0, Date.parse(retryAfter!) - Date.now());
        // Server hints are advisory: never wait or block longer than an hour.
        const wait = Math.min(
          3600000,
          Math.max(
            0,
            headerDelay || 0,
            (error as BridgeProblemError).data?.retry_after_ms || 0,
            (error as BridgeProblemError).retry_after_ms || 0,
            (limited ? 30000 : 1000) * 2 ** attempt
          )
        );
        const until = Date.now() + wait;
        localCooldowns.set(job.owner!, Math.max(localCooldowns.get(job.owner!) || 0, until));
        if (limited) await traffic('traffic-cooldown', job, { until });
        if (job.optional) throw error;
        if (attempt >= 4) throw error;
        await waitUntil(
          until,
          job,
          limited ? 'Waiting for Reddit’s request limit…' : 'Retrying after a connection error…'
        );
      }
    }
  }
  function stateOf(room: RawRoom) {
    return mergeState(listOf(room.invite_state), listOf(room.state));
  }
  function mergeState(...groups: RawStateEvent[][]): RawStateEvent[] {
    const events = new Map<string, RawStateEvent>();
    for (const group of groups)
      for (const event of group) {
        const key = `${event.type}\u0000${event.state_key || ''}`,
          before = events.get(key);
        if (
          !before?.origin_server_ts ||
          !event.origin_server_ts ||
          event.origin_server_ts >= before.origin_server_ts
        )
          events.set(key, event);
      }
    return [...events.values()];
  }
  function cachedRoom(native: MatrixRoom): RawRoom {
    const state: RawStateEvent[] = [];
    for (const type of ['com.reddit.chat.type', 'm.room.name', 'm.room.avatar']) {
      const event = native.getStateEvents?.(type, '') || native.currentState?.getStateEvents?.(type, '');
      if (event?.getContent)
        state.push({ type, state_key: '', content: event.getContent(), origin_server_ts: event.getTs?.() });
    }
    for (const member of native.getMembers?.() || []) {
      const event = member.events?.member;
      state.push({
        type: 'm.room.member',
        state_key: member.userId,
        sender: event?.getSender?.(),
        origin_server_ts: event?.getTs?.(),
        unsigned: event?.getUnsigned?.(),
        content: event?.getContent?.() || {
          membership: member.membership || 'join',
          displayname: member.rawDisplayName || member.name,
          avatar_url: member.getMxcAvatarUrl?.()
        }
      });
    }
    return {
      room_id: native.roomId,
      state,
      ...(unreadCount(native) !== undefined
        ? { unread_notifications: { notification_count: unreadCount(native) } }
        : {}),
      membership: native.getMyMembership?.() || '',
      summary: { 'm.heroes': native.summaryHeroes || [] },
      nativeName: native.name,
      timestamp: native.getLastActiveTimestamp?.() || 0
    };
  }
  function participantIds(raw: RawRoom, direct: Map<string, string[]>, own: string): string[] {
    const type = stateOf(raw).find((event) => event.type === 'com.reddit.chat.type')?.content;
    return [
      ...new Set([
        ...(direct.get(raw.room_id) || []),
        ...(type?.participants || []),
        ...(raw.summary?.['m.heroes'] || []),
        ...stateOf(raw)
          .filter(
            (event) =>
              event.type === 'm.room.member' && ['join', 'invite'].includes(event.content?.membership!)
          )
          .map((event) => event.state_key!)
      ])
    ].filter((id) => typeof id === 'string' && id !== own);
  }
  const directoryScans = new Map<string, DirectoryScan>();
  async function retainedRoomState(
    ctx: BridgeContext,
    job: BridgeJob,
    roomId: string,
    expectedIds: string[] = []
  ) {
    const owner = ctx.client.getUserId();
    if (!roomStateCaches.has(owner)) roomStateCaches.set(owner, new Map());
    const cache = roomStateCaches.get(owner)!;
    let entry = cache.get(roomId);
    if (!entry || Date.now() - entry.time > 3600000) {
      // Reading state does not register a peek or add the room to Reddit's model.
      const promise = (async () => {
        let members: RawStateEvent[] = [];
        try {
          const data = await retryRead(
            () =>
              ctx.client.http.authedRequest<{ chunk?: RawStateEvent[] }>(
                'GET',
                '/rooms/' + encodeURIComponent(roomId) + '/members'
              ),
            job
          );
          if (!Array.isArray(data.chunk))
            throw problem('Reddit did not return participant metadata for this conversation.');
          members = data.chunk;
          rememberMembers(members, ctx);
        } catch (error) {
          if (
            (error as BridgeProblemError).httpStatus !== 403 &&
            (error as BridgeProblemError).httpStatus !== 404
          )
            throw error;
        }
        if (expectedIds.length && expectedIds.every((id) => identityCache(ctx).get(id)?.name)) return members;
        const data = await retryRead(
          () =>
            ctx.client.http.authedRequest<{ state?: RawStateEvent[] }>(
              'GET',
              '/rooms/' + encodeURIComponent(roomId) + '/events',
              {
                before: 1,
                include: 'timeline,state'
              }
            ),
          job
        );
        if (!Array.isArray(data.state))
          throw problem('Reddit did not return participant metadata for this conversation.');
        rememberMembers(data.state, ctx);
        return mergeState(members, data.state);
      })().catch((error) => {
        cache.delete(roomId);
        throw error;
      });
      entry = { promise, time: Date.now() };
      cache.set(roomId, entry);
    }
    const state = await entry.promise;
    check(job);
    return state;
  }
  function roomKind(raw: RawRoom, direct: Map<string, string[]>, own: string) {
    const kind = stateOf(raw).find((event) => event.type === 'com.reddit.chat.type')?.content?.type;
    return (
      kind || (direct.has(raw.room_id) || participantIds(raw, direct, own).length === 1 ? 'direct' : 'group')
    );
  }
  function directoryRecords(
    rooms: Map<string, RawRoom>,
    direct: Map<string, string[]>,
    people: Map<string, ProfileEntry>,
    ctx: BridgeContext
  ): ConversationRecord[] {
    const own = ctx.client.getUserId();
    return [...rooms.values()]
      .map((raw) => {
        const state = stateOf(raw),
          value = (type: string) => state.find((event) => event.type === type)?.content;
        const participants = participantIds(raw, direct, own),
          type = roomKind(raw, direct, own);
        const directRoom = ['direct', 'reddit_titled_direct'].includes(type);
        const person = resolvedIdentity(participants[0], people.get(participants[0]), ctx);
        const saved = knownConversations.get(raw.room_id);
        const native = ctx.client.getRoom?.(raw.room_id);
        const nativeName = [native?.name, raw.nativeName].find((name) => name && name !== 'Empty room') || '';
        const savedName = saved?.name && saved.name !== 'Empty room' ? saved.name : '';
        const name =
          value('m.room.name')?.name ||
          (directRoom
            ? person.name || savedName || nativeName || 'Username unavailable'
            : nativeName ||
              savedName ||
              (raw.pendingInvite ? 'Chat request' : type === 'reddit_modmail' ? 'Modmail' : 'Group chat'));
        const avatar = directRoom
          ? person.avatar || saved?.avatar || ''
          : safeImage(value('m.room.avatar')?.url, ctx.client);
        const membership =
          state.find((event) => event.type === 'm.room.member' && event.state_key === own)?.content
            ?.membership ||
          raw.membership ||
          native?.getMyMembership?.() ||
          saved?.membership ||
          '';
        return {
          id: raw.room_id,
          name,
          avatar,
          type,
          membership,
          ...(unreadCount(native, raw) !== undefined ? { unreadCount: unreadCount(native, raw) } : {}),
          hidden: Boolean(
            native?.getAccountData?.('com.reddit.hidden_chat')?.getContent?.()?.hidden || saved?.hidden
          ),
          historicalName: directRoom && person.historical,
          accountUnavailable: directRoom && person.unavailable,
          accountState: directRoom && person.unavailable ? person.accountState : '',
          aliases: participants.flatMap((id) => resolvedIdentity(id, people.get(id), ctx).aliases),
          participantIds: participants,
          participants: participants
            .map((id) => resolvedIdentity(id, people.get(id), ctx).name)
            .filter(Boolean),
          identities: participants.map((id) => identityRecord(id, people.get(id), ctx)),
          status: raw.pendingInvite
            ? 'invite-pending'
            : raw.participantAccessDenied
              ? 'participants-unavailable'
              : '',
          identityPending:
            type !== 'reddit_modmail' &&
            (Boolean(raw.participantAccessDenied || raw.pendingInvite) ||
              participants.some((id) => {
                const person = resolvedIdentity(id, people.get(id), ctx),
                  retained = identityCache(ctx).get(id);
                return (
                  !person.name || (person.unavailable && !person.historical && !retained?.recoveryCheckedAt)
                );
              })),
          timestamp: Math.max(raw.timestamp || 0, saved?.timestamp || 0, latestMessageTime(raw)),
          lastSeq: String(raw.last_seq_id ?? saved?.lastSeq ?? ''),
          href: '/room/' + encodeURIComponent(raw.room_id)
        };
      })
      .sort((a, b) => b.timestamp - a.timestamp);
  }
  function latestMessageTime(raw: RawRoom) {
    const events = listOf(raw.chunk || raw.timeline) as MatrixRawEvent[];
    return Math.max(
      0,
      ...events
        .filter((e) => ['m.room.message', 'm.sticker'].includes(e.type))
        .map((e) => e.origin_server_ts || 0)
    );
  }
  const activityScans = new Map<string, ActivityScan>();
  async function activity(ctx: BridgeContext, job: BridgeJob, request: BridgeRequest) {
    const own = ctx.client.getUserId();
    let scan = activityScans.get(own);
    if (!scan) {
      scan = {
        cursor: typeof request.activityCursor === 'string' ? request.activityCursor : null,
        seen: new Set(),
        records: new Map(),
        finished: false
      };
      activityScans.set(own, scan);
    }
    while (!scan.finished) {
      const options: Record<string, unknown> = { page_size: 200, include: { timeline: true } };
      if (scan.cursor) options.next_batch = scan.cursor;
      const data = await retryRead(() => ctx.client.getRoomList!(options), job);
      check(job);
      if (!Array.isArray(data.rooms))
        throw problem('Reddit did not return conversation activity. Please retry.');
      for (const raw of data.rooms) {
        rememberMembers(stateOf(raw), ctx);
        publishCache(ctx, raw.room_id, listOf(raw.chunk || raw.timeline), 'directory');
        const saved = knownConversations.get(raw.room_id);
        if (!saved) continue;
        const timestamp = Math.max(saved.timestamp || 0, latestMessageTime(raw));
        scan.records.set(raw.room_id, {
          ...saved,
          timestamp,
          ...(raw.last_seq_id != null ? { lastSeq: String(raw.last_seq_id) } : {})
        });
      }
      const next = data.next_batch;
      if (
        next &&
        (typeof next !== 'string' || scan.seen.has(next) || next === scan.cursor || !data.rooms.length)
      )
        throw problem('Reddit activity pagination stopped advancing.');
      scan.cursor = next || null;
      scan.finished = !next;
      if (next) scan.seen.add(next);
      emit(request, {
        progress: {
          records: [...scan.records.values()],
          loaded: scan.records.size,
          label: 'Loading last conversation dates…',
          activityCursor: scan.cursor,
          activityComplete: scan.finished
        }
      });
    }
    for (const record of scan.records.values()) knownConversations.set(record.id, record);
    return [...scan.records.values()];
  }
  async function conversations(ctx: BridgeContext, job: BridgeJob, request: BridgeRequest) {
    const own = ctx.client.getUserId(),
      delta = Array.isArray(request.knownIds),
      rooms = new Map<string, RawRoom>(),
      direct = new Map<string, string[]>();
    const directMap = ctx.client.getAccountData?.('m.direct')?.getContent() || {};
    for (const [user, ids] of Object.entries(directMap))
      if (Array.isArray(ids))
        for (const id of ids) {
          if (!direct.has(id)) direct.set(id, []);
          direct.get(id)!.push(user);
        }
    for (const native of ctx.client.getRooms?.() || [])
      if (native.roomId && owned(ctx, native.roomId)) {
        const raw = cachedRoom(native);
        rememberMembers(stateOf(raw), ctx);
        rooms.set(native.roomId, raw);
      }
    if (delta) {
      const changed = new Set(request.changedIds || []);
      for (const id of request.knownIds!) if (!changed.has(id)) rooms.delete(id);
      for (const id of changed)
        if (!rooms.has(id)) {
          const saved = knownConversations.get(id);
          if (!saved) continue;
          rooms.set(
            id,
            knownRoomStates.get(id) || {
              room_id: id,
              state: [
                {
                  type: 'com.reddit.chat.type',
                  content: {
                    type: saved.type || 'direct',
                    participants: [own, ...(saved.participantIds || [])]
                  }
                }
              ]
            }
          );
        }
      for (const [id, people] of direct)
        if (!request.knownIds!.includes(id) && !rooms.has(id) && owned(ctx, id))
          rooms.set(id, { room_id: id, state: [] });
    } else {
      job.stage = 'conversation directory';
      let scan = directoryScans.get(own);
      if (request.restart || !scan || Date.now() - scan.startedAt > 300000) {
        const cursor =
          !request.restart && typeof request.directoryCursor === 'string' ? request.directoryCursor : null;
        const saved: [string, RawRoom][] = cursor
          ? [...knownConversations.values()].map((r) => [
              r.id,
              {
                room_id: r.id,
                timestamp: r.timestamp,
                state: [
                  {
                    type: 'com.reddit.chat.type',
                    content: { type: r.type, participants: [own, ...r.participantIds] }
                  }
                ]
              }
            ])
          : [];
        scan = {
          rooms: new Map(saved),
          cursor,
          seenCursors: new Set(),
          finished: false,
          startedAt: Date.now()
        };
        directoryScans.set(own, scan);
      }
      while (!scan.finished) {
        const options: Record<string, unknown> = { page_size: 200, include: { state: true, timeline: true } };
        if (scan.cursor) options.next_batch = scan.cursor;
        const data = await retryRead(() => ctx.client.getRoomList!(options), job);
        check(job);
        if (!Array.isArray(data.rooms))
          throw problem('Reddit returned an unexpected room directory. Search is incomplete.');
        for (const raw of data.rooms) {
          if (typeof raw?.room_id !== 'string')
            throw problem('Reddit returned an invalid conversation ID. Search is incomplete.');
          rememberMembers(stateOf(raw), ctx);
          const metadata: RawRoom = { ...raw, timestamp: latestMessageTime(raw) };
          delete metadata.chunk;
          delete metadata.timeline;
          scan.rooms.set(raw.room_id, metadata);
          publishCache(ctx, raw.room_id, listOf(raw.chunk || raw.timeline), 'directory');
          const existing = rooms.get(raw.room_id);
          rooms.set(raw.room_id, {
            ...existing,
            ...metadata,
            timestamp: Math.max(existing?.timestamp || 0, metadata.timestamp!),
            state: mergeState(stateOf(existing || ({} as RawRoom)), stateOf(raw))
          });
          knownRoomStates.set(raw.room_id, metadata);
        }
        const next = data.next_batch;
        if (next !== undefined && next !== null && next !== '' && typeof next !== 'string')
          throw problem('Reddit returned an invalid room cursor. Search is incomplete.');
        if (next && (next === scan.cursor || scan.seenCursors.has(next) || !data.rooms.length))
          throw problem('Reddit room pagination stopped advancing. Search is incomplete.');
        scan.cursor = next || null;
        scan.finished = !next;
        if (next) scan.seenCursors.add(next);
        job.loaded = scan.rooms.size;
        emit(request, {
          progress: {
            loaded: scan.rooms.size,
            label: 'Building your conversation directory…',
            records: directoryRecords(new Map([...scan.rooms, ...rooms]), direct, profileCache(ctx), ctx),
            directoryCursor: scan.cursor,
            discoveryComplete: scan.finished
          }
        });
      }
      // Reuse completed pages after a failed metadata phase, and resume failed pages.
      for (const [id, raw] of scan.rooms) {
        const existing = rooms.get(id);
        rooms.set(id, {
          ...existing,
          ...raw,
          timestamp: Math.max(existing?.timestamp || 0, raw.timestamp || 0),
          state: mergeState(stateOf(existing || ({} as RawRoom)), stateOf(raw))
        });
        knownRoomStates.set(id, raw);
      }
      // Seed backfill freshness directly from a complete from-scratch directory scan so the first search avoids repeating /rooms.
      if (scan.finished && !request.directoryCursor) {
        const roster = new Map<string, FreshRoomMeta>();
        for (const [id, raw] of scan.rooms) {
          const saved = knownConversations.get(id);
          roster.set(id, {
            roomId: id,
            lastSeq: raw.last_seq_id != null ? String(raw.last_seq_id) : saved?.lastSeq || '',
            membership: raw.membership || saved?.membership || 'join',
            timestamp: Math.max(raw.timestamp || 0, saved?.timestamp || 0)
          });
        }
        backfillFreshnessAt.set(own, { at: Date.now(), rooms: roster });
      }
    }
    job.stage = 'conversation participants';
    const unresolved = [...rooms.values()].filter(
      (raw) => roomKind(raw, direct, own) !== 'reddit_modmail' && !participantIds(raw, direct, own).length
    );
    for (const raw of unresolved) {
      // Invitations and departed rooms may deny membership reads even though
      // Reddit includes them in its directory. One such room must not block
      // accessible conversations or discard the already-resolved identities.
      const membership =
        stateOf(raw).find((event) => event.type === 'm.room.member' && event.state_key === own)?.content
          ?.membership || raw.membership;
      if (membership === 'invite') {
        raw.pendingInvite = true;
        continue;
      }
      const saved = knownConversations.get(raw.room_id);
      if (
        membership === 'leave' ||
        membership === 'ban' ||
        (saved?.status === 'participants-unavailable' &&
          membership === saved.membership &&
          !request.refreshProfiles &&
          !request.changedIds?.includes(raw.room_id))
      ) {
        raw.participantAccessDenied = true;
        continue;
      }
      try {
        const data = await retryRead(
          () =>
            ctx.client.http.authedRequest<{ chunk?: RawStateEvent[] }>(
              'GET',
              '/rooms/' + encodeURIComponent(raw.room_id) + '/members',
              {
                not_membership: 'leave'
              }
            ),
          job
        );
        if (!Array.isArray(data.chunk))
          throw problem('Reddit did not return conversation participants. Search is incomplete.');
        raw.state = mergeState(stateOf(raw), data.chunk);
        rememberMembers(data.chunk, ctx);
      } catch (error) {
        const status = Number(
          (error as BridgeProblemError).httpStatus ||
            (error as BridgeProblemError).status ||
            (error as BridgeProblemError).response?.status
        );
        if (status !== 403 && status !== 404) throw error;
        check(job);
        raw.participantAccessDenied = true;
      }
    }
    const ids = [...rooms.values()]
      .filter((raw) => roomKind(raw, direct, own) !== 'reddit_modmail')
      .flatMap((raw) => participantIds(raw, direct, own));
    job.stage = 'profiles';
    const observedIds = new Set(
      (request.profileChangedIds || []).flatMap((id) =>
        rooms.has(id) ? participantIds(rooms.get(id)!, direct, own) : []
      )
    );
    const people = await profiles(ids, ctx, job, {
      refresh: Boolean(request.refreshProfiles),
      readNative: observedIds,
      onBatch: (people) =>
        emit(request, {
          progress: {
            loaded: people.size,
            label: 'Loading usernames…',
            records: directoryRecords(rooms, direct, people, ctx)
          }
        })
    });
    job.stage = 'retained participant names';
    for (const raw of rooms.values()) {
      if (roomKind(raw, direct, own) === 'reddit_modmail') continue;
      const missing = participantIds(raw, direct, own).filter((id) => {
        const person = people.get(id),
          retained = identityCache(ctx).get(id);
        return (
          (person?.deleted || !retainedUsername(person?.name)) &&
          !retained?.name &&
          (!retained?.recoveryCheckedAt || Date.now() - retained.recoveryCheckedAt > 3600000)
        );
      });
      if (!missing.length) continue;
      try {
        raw.state = mergeState(stateOf(raw), await retainedRoomState(ctx, job, raw.room_id, missing));
      } catch (error) {
        if (
          (error as BridgeProblemError).httpStatus !== 403 &&
          (error as BridgeProblemError).httpStatus !== 404
        )
          throw error;
      }
      for (const id of missing) {
        const retained = identityCache(ctx).get(id) || { name: '', aliases: [], time: 0 };
        identityCache(ctx).set(id, {
          ...retained,
          recoveryCheckedAt: Date.now(),
          recoveryStatus: retained.name ? 'recovered' : 'unavailable'
        });
      }
    }
    const records = directoryRecords(rooms, direct, people, ctx);
    for (const record of records) knownConversations.set(record.id, record);
    return records;
  }
  function nativeEventLoaded(ctx: BridgeContext, roomId: string, eventId: string) {
    const room = ctx.client.getRoom?.(roomId);
    // Persistent search/history caches cannot establish that Reddit can already
    // render this event. Only skip its loader for an event in the native model.
    try {
      return Boolean(
        room?.findEventById?.(eventId) || room?.getUnfilteredTimelineSet?.()?.findEventById?.(eventId)
      );
    } catch {
      return false;
    }
  }
  async function prepareNavigation(ctx: BridgeContext, job: BridgeJob, roomId: string) {
    if (ctx.client.getRoom?.(roomId)) return;
    const record = knownConversations.get(roomId);
    const cached = knownRoomStates.get(roomId);
    if (cached?.chunk && ctx.client.storeInactiveRoom) {
      check(job);
      ctx.client.storeInactiveRoom(cached);
      return;
    }
    if (record?.type && !['direct', 'reddit_titled_direct'].includes(record.type)) return;
    if (!record?.participantIds?.[0] || !ctx.client.getRoomList || !ctx.client.storeInactiveRoom) return;
    const data = await retryRead(
      () =>
        ctx.client.getRoomList!({
          with_user: record.participantIds[0],
          type: 'direct',
          include: { state: true, timeline: true }
        }),
      job
    );
    const raw = data.rooms?.find((room) => room.room_id === roomId);
    if (!raw) throw problem('This conversation is no longer available to your account.');
    check(job);
    rememberMembers(stateOf(raw), ctx);
    publishCache(ctx, roomId, listOf(raw.chunk || raw.timeline), 'navigation');
    ctx.client.storeInactiveRoom(raw);
  }
  function sequence(event: { seq_id?: number | string }) {
    const end = String(event.seq_id ?? '')
      .split('.')
      .at(-1);
    const number = Number(end?.replace(/^[a-z]/i, ''));
    return end && Number.isSafeInteger(number) && number >= 0 ? number : null;
  }
  function historyProgress(
    ctx: BridgeContext,
    job: BridgeJob,
    room: HistoryRoomState,
    label: string,
    ids?: string[]
  ) {
    job.loaded = room.events.size;
    rememberRenderedIdentities(ctx);
    emit(job.request, {
      progress: {
        loaded: room.events.size,
        label,
        records: projectHistory(room, ctx, ids),
        redacted: [...room.removed],
        complete: room.complete
      }
    });
  }
  function historyDateStart(dates: DateRangeInput | undefined) {
    if (!dates?.from) return -Infinity;
    const value = dates.from;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value))
      throw problem('Choose a valid start date.');
    const [y, m, d] = value.split('-').map(Number),
      date = new Date(y, m - 1, d);
    if (date.getFullYear() !== y || date.getMonth() !== m - 1 || date.getDate() !== d)
      throw problem('Choose a valid start date.');
    return date.getTime();
  }
  function historyDateEnd(dates: DateRangeInput | undefined) {
    if (!dates?.to) return Infinity;
    const date = new Date(historyDateStart({ from: dates.to }));
    date.setDate(date.getDate() + 1);
    return date.getTime();
  }
  function scopeCoversDate(scope: RCSHistoryScope, start: number) {
    return (
      scope.done ||
      (Number.isFinite(start) && scope.headVerified && scope.dateOrderSafe && scope.coveredStart < start)
    );
  }
  function rangeCovered(room: HistoryRoomState, start: number) {
    return (
      scopeCoversDate(histories.scope(room, ''), start) &&
      [...room.roots.keys()].every(
        (parent) => scopeCoversDate(histories.scope(room, parent), start) && !room.dirtyThreads.has(parent)
      )
    );
  }
  async function readTimeline(
    ctx: BridgeContext,
    job: BridgeJob,
    room: HistoryRoomState,
    parent: string,
    refresh = false
  ) {
    const scope = histories.scope(room, parent);
    if (scope.done && !refresh) return;
    if (!refresh && scopeCoversDate(scope, job.dateStart?.() ?? -Infinity)) return;
    const persistedSpans = (room.persistedCoverage?.spans?.[parent] || [])
      .slice()
      .sort((a, b) => a.hi - b.hi);
    let topSpan = !scope.headVerified && persistedSpans.length ? persistedSpans.at(-1)! : null;
    if (topSpan) room.resumedFromStore = true;
    const wasDone = scope.done,
      refreshing = scope.headVerified && refresh,
      resumeCursor = scope.cursor;
    const baseline = refreshing ? new Set(scope.verifiedIds) : null;
    const rootCount = room.roots.get(parent)?.count || 0;
    let cursor = refreshing ? null : scope.cursor;
    while (true) {
      check(job);
      const params: Record<string, unknown> = { dir: 'b', before: 100, include: 'timeline,state' };
      if (parent) params.parent = parent;
      if (cursor !== null) params.seq = String(cursor);
      const data = await retryRead(
        () =>
          ctx.client.http.authedRequest<{ state?: RawStateEvent[]; events?: MatrixRawEvent[] }>(
            'GET',
            '/rooms/' + encodeURIComponent(room.roomId) + '/events',
            params
          ),
        job
      );
      check(job);
      rememberMembers(listOf(data.state), ctx);
      if (!Array.isArray(data.events))
        throw problem('Reddit returned an unexpected message history. Search is incomplete.');
      rememberMembers(data.events as RawStateEvent[], ctx);
      let overlap = false;
      const changed = new Set<string>();
      const legacyLatestId = room.persistedCoverage?.legacyComplete ? room.persistedCoverage.latest?.e : '';
      let overlapLegacy = false;
      for (const event of data.events)
        if (event.event_id) {
          if (baseline?.has(event.event_id)) overlap = true;
          if (legacyLatestId && event.event_id === legacyLatestId) overlapLegacy = true;
          for (const id of histories.accept(room, event)) changed.add(id);
          scope.verifiedIds.add(event.event_id);
        }
      const values = data.events.map(sequence).filter((value): value is number => value !== null);
      if (data.events.length && !values.length)
        throw problem('Reddit did not provide a history cursor. Search is incomplete.');
      const oldest = values.length ? Math.min(...values) : 0;
      const newest = values.length ? Math.max(...values) : cursor !== null ? cursor : 0;
      const reqHi = cursor !== null ? cursor : newest;
      const dated = data.events
        .filter((event) => ['m.room.message', 'm.sticker'].includes(event.type))
        .sort((a, b) => sequence(a)! - sequence(b)!);
      let tLo = 0,
        tHi = 0;
      if (dated.length) {
        tLo = dated[0].origin_server_ts || 0;
        tHi = dated.at(-1)!.origin_server_ts || 0;
        const chronological = dated.every(
          (event, i) =>
            Number.isFinite(event.origin_server_ts) &&
            event.origin_server_ts! > 0 &&
            (!i || event.origin_server_ts! >= dated[i - 1].origin_server_ts!)
        );
        if (
          !chronological ||
          (scope.headVerified &&
            !refreshing &&
            chronological &&
            dated.at(-1)!.origin_server_ts! > scope.coveredStart)
        )
          scope.dateOrderSafe = false;
        if (chronological) scope.coveredStart = Math.min(scope.coveredStart, dated[0].origin_server_ts!);
      }
      if (scope.cursor === null || refreshing) scope.headVerified = true;
      const touchesPersisted = Boolean(topSpan && (!data.events.length || oldest <= topSpan.hi + 1));
      const hasCreate = !parent && data.events.some((event) => event?.type === 'm.room.create');
      const done =
        !data.events.length ||
        oldest === 0 ||
        hasCreate ||
        (overlap && wasDone) ||
        Boolean(touchesPersisted && topSpan!.bottom) ||
        Boolean(!parent && overlapLegacy);
      const spanMeta: SpanMeta = {
        p: parent,
        lo: touchesPersisted ? Math.min(oldest, topSpan!.lo) : oldest,
        hi: Math.max(reqHi, newest),
        tLo,
        tHi,
        bottom: Boolean(done && (!overlap || wasDone)),
        src: 'history',
        ...(overlapLegacy ? { overlapLegacy: true } : {})
      };
      publishCache(
        ctx,
        room.roomId,
        data.events,
        'history-page',
        room.dirtyThreads.size ? { complete: false, dateComplete: false } : undefined,
        [],
        spanMeta
      );
      if (done) {
        histories.finishScope(room, parent);
        if (!parent || (room.roots.get(parent)?.count || 0) <= rootCount) room.dirtyThreads.delete(parent);
      } else if (touchesPersisted) {
        // Head gap closed: jump straight below the persisted span without refetching its messages.
        const jumped = topSpan!.lo - 1;
        if (topSpan!.tLo > 0) scope.coveredStart = Math.min(scope.coveredStart, topSpan!.tLo);
        topSpan = null;
        if (jumped < 0) {
          histories.finishScope(room, parent);
        } else {
          cursor = jumped;
          scope.cursor = scope.cursor === null ? jumped : Math.min(scope.cursor, jumped);
        }
      } else {
        const next =
          refreshing && overlap && resumeCursor !== null ? Math.min(oldest - 1, resumeCursor) : oldest - 1;
        if (cursor !== null && next >= cursor)
          throw problem('Reddit history pagination stopped advancing. Search is incomplete.');
        cursor = next;
        scope.cursor = scope.cursor === null ? next : Math.min(scope.cursor, next);
      }
      histories.readiness(room);
      historyProgress(ctx, job, room, parent ? 'Searching replies…' : 'Searching older messages…', [
        ...changed
      ]);
      if (scope.done || scopeCoversDate(scope, job.dateStart?.() ?? -Infinity)) {
        if (parent && (room.roots.get(parent)?.count || 0) <= rootCount) room.dirtyThreads.delete(parent);
        return;
      }
    }
  }
  // People previews (docs/chat-history-search-spec.md, People Previews): a chat on screen with no saved message yet gets
  // its newest events read once through Reddit's own client (the newest 20, and 20 more only if none was a message),
  // saved like a directory page. Nothing else is read; Reddit's own timelines are not touched.
  const previewMessage = (event: MatrixRawEvent) =>
    ['m.room.message', 'm.sticker'].includes(event?.type) &&
    event.content?.['m.relates_to']?.rel_type !== 'm.replace' &&
    !event.unsigned?.redacted_because &&
    Object.keys(event.content || {}).length > 0;
  async function latest(ctx: BridgeContext, job: BridgeJob, request: BridgeRequest) {
    job.stage = 'latest messages';
    const roomIds = [...new Set(request.roomIds)].slice(0, 20),
      rooms: Record<string, string> = {};
    for (const roomId of roomIds) {
      check(job);
      let cursor: number | null = null,
        found = false,
        read = 0;
      try {
        for (let page = 0; page < 2 && !found; page++) {
          const params: Record<string, unknown> = { dir: 'b', before: 20, include: 'timeline' };
          if (cursor !== null) params.seq = String(cursor);
          const data = await retryRead(
            () =>
              ctx.client.http.authedRequest<{ events?: MatrixRawEvent[] }>(
                'GET',
                '/rooms/' + encodeURIComponent(roomId) + '/events',
                params
              ),
            job
          );
          check(job);
          const events = Array.isArray(data?.events) ? data.events : [];
          rememberMembers(events as RawStateEvent[], ctx);
          read += events.length;
          if (events.length) publishCache(ctx, roomId, events, 'directory');
          found = events.some(previewMessage);
          const seqs = events.map(sequence).filter((value): value is number => value !== null);
          if (!events.length || !seqs.length) break;
          const next = Math.min(...seqs) - 1;
          if (next < 0 || next === cursor) break;
          cursor = next;
        }
        rooms[roomId] = found ? 'found' : read ? 'none' : 'empty';
      } catch (error) {
        if (job.cancelled) throw error;
        rooms[roomId] =
          (error as BridgeProblemError).httpStatus === 403 || (error as BridgeProblemError).httpStatus === 404
            ? 'inaccessible'
            : 'failed';
      }
    }
    if (cacheConsumerReady) await flushNativeCache(job as { owner: string }, () => check(job));
    return { rooms };
  }
  async function history(ctx: BridgeContext, job: BridgeJob, roomId: string, request: BridgeRequest) {
    job.stage = 'message history';
    rememberRenderedIdentities(ctx);
    const room = histories.get(job.owner!, roomId) as HistoryRoomState;
    job.requestedDates = job.requestedDates || request.dates || {};
    historyDateStart(job.requestedDates);
    historyDateEnd(job.requestedDates);
    if (!room.hydratedFromStore && cacheConsumerReady) {
      const covRes = await storeControl('coverage', job.owner!, { roomIds: [roomId] }, job).catch(() => null);
      room.hydratedFromStore = true;
      const savedCov = covRes?.rooms?.[roomId] || null;
      if (savedCov) {
        room.persistedCoverage = savedCov;
        for (const [p, info] of Object.entries(savedCov.threads || {}) as [string, PersistedThreadInfo][]) {
          if (!room.roots.has(p)) histories.rememberThread(room, p, info.root, info.count);
          const tspans = savedCov.spans?.[p] || [];
          const ttop = tspans.length ? tspans[tspans.length - 1] : null;
          if (!ttop?.bottom || info.dirty) room.dirtyThreads.add(p);
        }
      }
    }
    const native = ctx.client.getRoom?.(roomId);
    if (native) rememberMembers(stateOf(cachedRoom(native)), ctx);
    const live =
      native?.getLiveTimeline?.()?.getEvents?.() || native?.getUnfilteredTimelineSet?.()?.getEvents?.() || [];
    const cached = [
      ...live,
      ...(native?.getThreads?.() || []).flatMap(
        (thread) => [thread.rootEvent, ...(thread.events || [])].filter(Boolean) as MatrixEventLike[]
      )
    ];
    publishCache(ctx, roomId, cached, 'native-memory');
    for (const value of cached) {
      const raw = (value as MatrixEventWrapper).event || (value as MatrixRawEvent);
      if (!room.events.has(raw.event_id)) histories.accept(room, raw);
    }
    if (room.events.size) historyProgress(ctx, job, room, 'Searching cached messages…');
    if ((room.complete || rangeCovered(room, historyDateStart(job.requestedDates))) && !request.refresh) {
      job.historyMeta = {
        complete: room.complete,
        dateComplete: true,
        dates: job.requestedDates,
        redacted: [...room.removed],
        ...(room.resumedFromStore ? { resumedFromStore: true } : {})
      };
      publishCache(ctx, roomId, [], 'history-verified', job.historyMeta as unknown as CacheCoverage);
      if (cacheConsumerReady) await flushNativeCache(job as { owner: string }, () => check(job));
      return projectHistory(room, ctx);
    }
    let load = room.loading;
    if (!load) {
      load = { jobs: new Set(), promise: null };
      room.loading = load;
    }
    load.jobs.add(job);
    if (!load.promise) {
      const shared: BridgeJob = {
        binding: job.binding,
        owner: job.owner,
        priority: 'interactive',
        loaded: room.events.size,
        dateStart: () =>
          Math.min(
            ...[...load!.jobs]
              .filter((job) => !job.cancelled)
              .map((job) => historyDateStart(job.requestedDates))
          ),
        get cancelled() {
          return ![...load!.jobs].some((job) => !job.cancelled);
        },
        request: {
          broadcast: (fields) => {
            for (const subscriber of load!.jobs) if (!subscriber.cancelled) emit(subscriber.request, fields);
          }
        }
      };
      load.promise = (async () => {
        do {
          await readTimeline(ctx, shared, room, '', Boolean(request.refresh));
          for (const [parent] of room.roots)
            await readTimeline(
              ctx,
              shared,
              room,
              parent,
              Boolean(request.refresh) || room.dirtyThreads.has(parent)
            );
          await profiles(
            [...room.events.values()]
              .filter(
                (event) =>
                  ['m.room.message', 'm.sticker'].includes(event.type) &&
                  event.content?.['m.relates_to']?.rel_type !== 'm.replace' &&
                  !room.removed.has(event.event_id) &&
                  [...load!.jobs].some(
                    (job) =>
                      !job.cancelled &&
                      event.origin_server_ts! >= historyDateStart(job.requestedDates) &&
                      event.origin_server_ts! < historyDateEnd(job.requestedDates)
                  )
              )
              .map((event) => event.sender),
            ctx,
            shared,
            { refresh: Boolean(request.refresh), optional: true }
          );
          check(shared);
          // A subscriber can widen dates or join during optional enrichment.
          // Continue the saved cursors before reporting its range as searched.
        } while (!rangeCovered(room, shared.dateStart!()));
        check(shared);
        histories.readiness(room);
        historyProgress(
          ctx,
          shared,
          room,
          room.complete
            ? 'Available history indexed'
            : rangeCovered(room, shared.dateStart!())
              ? 'Selected dates searched'
              : 'More replies are available'
        );
        return projectHistory(room, ctx);
      })().finally(() => {
        if (room.loading === load) room.loading = null;
        histories.trim();
      });
    }
    try {
      const records = await load.promise;
      check(job);
      job.historyMeta = {
        complete: room.complete,
        dateComplete: rangeCovered(room, historyDateStart(job.requestedDates)),
        dates: job.requestedDates,
        redacted: [...room.removed],
        ...(room.resumedFromStore ? { resumedFromStore: true } : {})
      };
      publishCache(ctx, roomId, [], 'history-verified', job.historyMeta as unknown as CacheCoverage);
      if (cacheConsumerReady) await flushNativeCache(job as { owner: string }, () => check(job));
      return records;
    } finally {
      load.jobs.delete(job);
    }
  }
  // Watermark max-heap & search-driven global history backfill (PLAN.md 3.5).
  const backfillFreshnessAt = new Map<string, { at: number; rooms: Map<string, FreshRoomMeta> }>(); // owner -> {at, rooms: Map<roomId, {lastSeq, membership, timestamp}>}
  const backfillReleasing = new Map<string, Promise<unknown>>(); // owner -> Promise (serializes rapid Stop -> Continue lease release on same tab)
  function releaseBackfillLease(job: BridgeJob | null | undefined) {
    const token = job?.leaseToken;
    if (!token) return Promise.resolve();
    job.leaseToken = '';
    const owner = job.owner!;
    const p = storeControl('backfill-lease', owner, { op: 'release', token })
      .catch(() => {})
      .finally(() => {
        if (backfillReleasing.get(owner) === p) backfillReleasing.delete(owner);
      });
    backfillReleasing.set(owner, p);
    return p;
  }
  class MaxHeap<T> {
    declare items: T[];
    declare key: (item: T) => number;
    constructor(keyFn: (item: T) => number) {
      this.items = [];
      this.key = keyFn;
    }
    get size() {
      return this.items.length;
    }
    peek() {
      return this.items[0];
    }
    push(item: T) {
      const a = this.items;
      a.push(item);
      let i = a.length - 1;
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (this.key(a[p]) >= this.key(a[i])) break;
        [a[p], a[i]] = [a[i], a[p]];
        i = p;
      }
    }
    pop() {
      const a = this.items;
      if (!a.length) return;
      const top = a[0],
        last = a.pop()!;
      if (a.length) {
        a[0] = last;
        let i = 0;
        const n = a.length;
        while (true) {
          let best = i,
            l = i * 2 + 1,
            r = l + 1;
          if (l < n && this.key(a[l]) > this.key(a[best])) best = l;
          if (r < n && this.key(a[r]) > this.key(a[best])) best = r;
          if (best === i) break;
          [a[i], a[best]] = [a[best], a[i]];
          i = best;
        }
      }
      return top;
    }
  }
  function mergeLocalSpan(spans: SpanMeta[], incoming: SpanMeta) {
    const overlapping: SpanMeta[] = [],
      kept: SpanMeta[] = [];
    for (const sp of spans) {
      if (sp.lo <= incoming.hi + 1 && incoming.lo <= sp.hi + 1) overlapping.push(sp);
      else kept.push(sp);
    }
    let lo = incoming.lo,
      hi = incoming.hi,
      tLo = incoming.tLo > 0 ? incoming.tLo : Infinity,
      tHi = incoming.tHi || 0,
      bottom = Boolean(incoming.bottom);
    for (const sp of overlapping) {
      if (sp.lo < lo) lo = sp.lo;
      if (sp.hi > hi) hi = sp.hi;
      if (sp.tLo > 0 && sp.tLo < tLo) tLo = sp.tLo;
      if (sp.tHi > tHi) tHi = sp.tHi;
      if (sp.bottom) bottom = true;
    }
    return [...kept, { lo, hi, tLo: Number.isFinite(tLo) ? tLo : 0, tHi, bottom }].sort(
      (a, b) => a.hi - b.hi
    );
  }
  function seqNumOf(value: unknown) {
    if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : null;
    if (typeof value !== 'string' || !value) return null;
    const end = value.split('.').at(-1),
      num = Number(end?.replace(/^[a-z]/i, ''));
    return end && Number.isSafeInteger(num) && num >= 0 ? num : null;
  }
  async function backfill(ctx: BridgeContext, job: BridgeJob, request: BridgeRequest) {
    job.stage = 'older chat messages';
    const owner = job.owner!;
    // Runtime contract gate (M9): disable backfill cleanly if native client shape changed.
    if (
      typeof ctx.client?.http?.authedRequest !== 'function' ||
      typeof ctx.client?.getRoomList !== 'function'
    ) {
      return {
        state: 'unavailable',
        reason: 'contract',
        searchedRooms: 0,
        totalRooms: 0,
        inaccessibleCount: 0,
        unreadableCount: 0,
        requestsUsed: 0
      };
    }
    if (backfillReleasing.has(owner)) await backfillReleasing.get(owner);
    check(job);
    const lease = await storeControl('backfill-lease', owner, { op: 'acquire' }, job).catch(() => null);
    if (lease?.busy) {
      emit(job.request, { progress: { state: 'other-tab', label: 'Searching in another tab…' } });
      return {
        state: 'other-tab',
        searchedRooms: 0,
        totalRooms: 0,
        inaccessibleCount: 0,
        unreadableCount: 0,
        requestsUsed: 0
      };
    }
    job.leaseToken = lease?.token || '';
    let leaseTimer = job.leaseToken
      ? setInterval(() => {
          if (job.leaseToken)
            storeControl('backfill-lease', owner, { op: 'renew', token: job.leaseToken }).catch(() => {});
        }, 25000)
      : null;
    let requestsUsed = 0,
      eventsSinceFlush = 0,
      bytesSinceFlush = 0;
    const startedAt = Date.now();
    const cleanCriteria = (c: Partial<QueryCriteria> | null | undefined): QueryCriteria | null => {
      if (!c || typeof c !== 'object') return null;
      return {
        query: typeof c.query === 'string' ? c.query.slice(0, 1000) : '',
        from: ['all', 'me', 'them'].includes(c.from!) ? c.from! : 'all',
        wholeWord: Boolean(c.wholeWord),
        dates: {
          from: typeof c.dates?.from === 'string' ? c.dates.from : '',
          to: typeof c.dates?.to === 'string' ? c.dates.to : ''
        },
        ...(Array.isArray(c.roomIds)
          ? { roomIds: c.roomIds.filter((id) => typeof id === 'string' && id && id.length <= 1000) }
          : {})
      };
    };
    const normalizePlan = (
      p: (Partial<BackfillPlan> & { queryCriteria?: Partial<QueryCriteria> | null }) | undefined
    ): BackfillPlan => ({
      roomIds: Array.isArray(p?.roomIds)
        ? p.roomIds.filter((id) => typeof id === 'string' && id && id.length <= 1000)
        : null,
      excludeRoomIds: Array.isArray(p?.excludeRoomIds)
        ? p.excludeRoomIds.filter((id) => typeof id === 'string' && id && id.length <= 1000)
        : null,
      start: Number.isFinite(p?.start) ? p!.start! : -Infinity,
      end: Number.isFinite(p?.end) ? p!.end! : Infinity,
      maxRequests:
        Number.isInteger(p?.maxRequests) && p!.maxRequests! > 0 && p!.maxRequests! <= 5000
          ? p!.maxRequests!
          : 300,
      maxMs: Number.isFinite(p?.maxMs) && p!.maxMs! > 0 ? Math.min(p!.maxMs!, 1800000) : 180000,
      refreshHeads: Boolean(p?.refreshHeads),
      targetMatches:
        Number.isInteger(p?.targetMatches) && p!.targetMatches! > 0 && p!.targetMatches! <= 100000
          ? p!.targetMatches!
          : 0,
      queryCriteria: cleanCriteria(p?.queryCriteria)
    });
    const initialPlan = normalizePlan(request.plan || (request as unknown as Partial<BackfillPlan>));
    job.plan =
      job.retargeted && job.plan
        ? {
            ...initialPlan,
            ...job.plan,
            queryCriteria:
              job.plan.queryCriteria !== undefined
                ? cleanCriteria(job.plan.queryCriteria)
                : initialPlan.queryCriteria
          }
        : initialPlan;
    job.retargeted = false;

    try {
      // 1. Freshness check: one ids-only /rooms traversal per session (or when requested) for all rooms incl. modmail.
      let fresh = backfillFreshnessAt.get(owner);
      const staleFresh = !fresh || job.plan.refreshHeads || Date.now() - fresh.at > 600000;
      let headsChecked = Boolean(fresh);
      if (staleFresh) {
        const roomRoster = new Map<string, FreshRoomMeta>();
        let cursor: string | null = null;
        const seen = new Set<string>();
        while (true) {
          check(job);
          const opts: Record<string, unknown> = { page_size: 200, include: { timeline: true } };
          if (cursor) opts.next_batch = cursor;
          const data = await retryRead(() => ctx.client.getRoomList!(opts), job);
          check(job);
          if (!Array.isArray(data?.rooms)) break;
          for (const raw of data.rooms) {
            if (typeof raw?.room_id !== 'string') continue;
            const timelineEvents = listOf(raw.chunk || raw.timeline);
            RCSChatOwnership!.confirm(ctx.client, raw.room_id);
            if (timelineEvents.length) publishCache(ctx, raw.room_id, timelineEvents, 'directory');
            const saved = knownConversations.get(raw.room_id);
            roomRoster.set(raw.room_id, {
              roomId: raw.room_id,
              lastSeq: raw.last_seq_id != null ? String(raw.last_seq_id) : saved?.lastSeq || '',
              membership: raw.membership || saved?.membership || 'join',
              timestamp: Math.max(raw.timestamp || 0, latestMessageTime(raw), saved?.timestamp || 0)
            });
          }
          const next = data.next_batch;
          if (!next || typeof next !== 'string' || seen.has(next) || next === cursor || !data.rooms.length)
            break;
          seen.add(next);
          cursor = next;
        }
        fresh = { at: Date.now(), rooms: roomRoster };
        backfillFreshnessAt.set(owner, fresh);
        headsChecked = true;
        const headUpdates: { roomId: string; lastSeq: string }[] = [];
        for (const r of roomRoster.values())
          if (r.lastSeq) headUpdates.push({ roomId: r.roomId, lastSeq: r.lastSeq });
        if (headUpdates.length)
          await storeControl('update-heads', owner, { heads: headUpdates }, job).catch(() => {});
      }

      // Also include any knownConversations not yet in fresh (e.g. cached before reload).
      const allRooms = new Map(fresh!.rooms);
      for (const [id, rec] of knownConversations)
        if (!allRooms.has(id))
          allRooms.set(id, {
            roomId: id,
            lastSeq: rec.lastSeq || '',
            membership: rec.membership || 'join',
            timestamp: rec.timestamp || 0
          });

      // 2. Read persisted coverage snapshot from rcs-chat-v2.
      const covRes = await storeControl('coverage', owner, {}, job);
      const savedRooms = covRes?.rooms || {};

      // Build mutable per-room backfill state (holds NO raw events — only spans, threads, cursors & timestamps).
      const roomStates = new Map<string, BackfillRoomState>();
      for (const [roomId, meta] of allRooms) {
        if (meta.membership === 'leave' || meta.membership === 'ban') continue;
        const cov: PersistedRoomCoverage = savedRooms[roomId] || {};
        const spansByScope = new Map<string, SpanMeta[]>();
        for (const [p, list] of Object.entries(cov.spans || {}))
          spansByScope.set(
            p,
            list.slice().sort((a, b) => a.hi - b.hi)
          );
        const headSeq = Math.max(seqNumOf(meta.lastSeq) ?? -1, cov.headSeen?.s ?? -1);
        const threads = new Map<string, BackfillThreadState>();
        for (const [p, info] of Object.entries(cov.threads || {}))
          threads.set(p, {
            root: info.root,
            count: info.count,
            dirty: Boolean(info.dirty),
            latestTs: info.latestTs || 0,
            rootTs: info.rootTs || 0
          });
        roomStates.set(roomId, {
          roomId,
          timestamp: Math.max(meta.timestamp || 0, cov.latest?.t || 0),
          headSeq: headSeq >= 0 ? headSeq : null,
          spans: spansByScope,
          threads,
          inaccessible: Boolean(cov.inaccessible),
          unknownCount: cov.unknownCount || 0,
          legacyComplete: Boolean(cov.legacyComplete),
          legacyLatestId: cov.latest?.e || '',
          headCursor: null,
          dateOrderUnsafe: false,
          activeScopes: 0,
          queuedScopes: new Set()
        });
      }

      const computeMainProgress = (st: BackfillRoomState, start: number): BackfillProgressInfo => {
        if (st.inaccessible) return { done: true, frontier: 0 };
        const mainSpans = st.spans.get('') || [];
        const top = mainSpans.length ? mainSpans[mainSpans.length - 1] : null;
        const needsHead = Boolean(!top || (st.headSeq !== null && top.hi < st.headSeq));
        const mainBelowStart = Boolean(
          !st.dateOrderUnsafe && !needsHead && Number.isFinite(start) && top!.tLo > 0 && top!.tLo < start
        );
        const roomBeforeStart = Boolean(
          !st.dateOrderUnsafe && Number.isFinite(start) && !top && st.timestamp > 0 && st.timestamp < start
        );
        const done = Boolean(
          (!needsHead && (top!.bottom || top!.lo === 0)) || mainBelowStart || roomBeforeStart
        );
        if (done) return { done: true, frontier: 0 };
        // Empty or undated rooms (timestamp === 0 after timeline-enabled /rooms scan) go to the bottom of the heap (1),
        // never Date.now(), so they do not pin the global watermark in the future and block certified-watermark early stop.
        const frontier = st.dateOrderUnsafe
          ? st.timestamp || Date.now()
          : !needsHead && top && top.tLo > 0
            ? top.tLo
            : st.timestamp || 1;
        const cursor = needsHead ? st.headCursor : top!.lo - 1;
        return { done: false, frontier, needsHead, cursor, top };
      };

      const computeThreadProgress = (
        st: BackfillRoomState,
        p: string,
        info: Partial<BackfillThreadState>,
        start: number
      ): BackfillProgressInfo => {
        if (st.inaccessible) return { done: true, frontier: 0 };
        if (!st.dateOrderUnsafe && Number.isFinite(start) && info.latestTs! > 0 && info.latestTs! < start)
          return { done: true, frontier: 0 };
        const tspans = st.spans.get(p) || [];
        const ttop = tspans.length ? tspans[tspans.length - 1] : null;
        const tNeedsHead = !ttop || info.dirty;
        const tBelowStart = Boolean(
          !st.dateOrderUnsafe && !tNeedsHead && Number.isFinite(start) && ttop!.tLo > 0 && ttop!.tLo < start
        );
        const done = Boolean((ttop && (ttop.bottom || ttop.lo === 0) && !info.dirty) || tBelowStart);
        if (done) return { done: true, frontier: 0 };
        const frontier = st.dateOrderUnsafe
          ? st.timestamp || Date.now()
          : !tNeedsHead && ttop && ttop.tLo > 0
            ? ttop.tLo
            : info.latestTs || Math.max(info.rootTs || 0, st.timestamp || 0) || 1;
        return {
          done: false,
          frontier,
          needsHead: tNeedsHead,
          cursor: tNeedsHead ? null : ttop!.lo - 1,
          top: ttop
        };
      };

      interface PlanState {
        heap: MaxHeap<BackfillHeapItem>;
        totalRooms: number;
        searchedRooms: number;
        inaccessibleCount: number;
        unreadableCount: number;
      }
      const buildPlanState = (): PlanState => {
        const plan = job.plan!;
        const excluded = plan.excludeRoomIds?.length ? new Set(plan.excludeRoomIds) : null;
        const baseIds = plan.roomIds
          ? plan.roomIds.filter((id) => roomStates.has(id))
          : [...roomStates.keys()];
        const scopeIds = excluded ? baseIds.filter((id) => !excluded.has(id)) : baseIds;
        const heap = new MaxHeap<BackfillHeapItem>((entry) => entry.frontier);
        let totalRooms = scopeIds.length,
          searchedRooms = 0,
          inaccessibleCount = 0,
          unreadableCount = 0;
        for (const id of scopeIds) {
          const st = roomStates.get(id)!;
          st.activeScopes = 0;
          st.queuedScopes = new Set();
          if (st.inaccessible) {
            inaccessibleCount++;
            continue;
          }
          if (st.unknownCount > 0) unreadableCount++;
          const mainProg = computeMainProgress(st, plan.start);
          if (!mainProg.done) {
            st.activeScopes++;
            st.queuedScopes.add('');
            heap.push({ st, parent: '', frontier: mainProg.frontier });
          }
          for (const [p, info] of st.threads) {
            const tProg = computeThreadProgress(st, p, info, plan.start);
            if (!tProg.done) {
              st.activeScopes++;
              st.queuedScopes.add(p);
              heap.push({ st, parent: p, frontier: tProg.frontier });
            }
          }
          if (st.activeScopes === 0) searchedRooms++;
        }
        return { heap, totalRooms, searchedRooms, inaccessibleCount, unreadableCount };
      };

      const SKEW_MS = 60000;
      const checkCertifiedTarget = async () => {
        const target = job.plan!.targetMatches;
        if (!(target > 0) || !job.plan!.queryCriteria || !state.heap.size) return null;
        const watermark = state.heap.peek()?.frontier || 0;
        if (!(watermark > 0)) return null;
        if (eventsSinceFlush > 0 && cacheConsumerReady) {
          await flushNativeCache(job as { owner: string }, () => check(job));
          eventsSinceFlush = 0;
          bytesSinceFlush = 0;
        }
        const res = await storeControl(
          'search-count',
          owner,
          { ...job.plan!.queryCriteria, minTimeExclusive: watermark + SKEW_MS, stopAt: target },
          job
        ).catch(() => null);
        if (res && res.certified! >= target) {
          return {
            state: 'paused',
            reason: 'target',
            watermark,
            certifiedCount: res.certified,
            searchedRooms: state.searchedRooms,
            totalRooms: state.totalRooms,
            inaccessibleCount: state.inaccessibleCount,
            unreadableCount: state.unreadableCount,
            requestsUsed
          };
        }
        return null;
      };

      let state = buildPlanState();
      const emitStatus = (status: string, extra: Record<string, unknown> = {}) => {
        const watermark = state.heap.peek()?.frontier || 0;
        emit(job.request, {
          progress: {
            state: status,
            watermark,
            searchedRooms: state.searchedRooms,
            totalRooms: state.totalRooms,
            inaccessibleCount: state.inaccessibleCount,
            unreadableCount: state.unreadableCount,
            requestsUsed,
            ...extra
          }
        });
      };

      // Fast path: if local cache already holds >= targetMatches strictly above watermark + skew, pause with 0 /events requests!
      const alreadyCertified = await checkCertifiedTarget();
      if (alreadyCertified) return alreadyCertified;

      emitStatus('running');
      let pagesSinceCheck = 0,
        nextCheckAt = 1;

      while (state.heap.size > 0) {
        check(job);
        if (job.retargeted) {
          job.retargeted = false;
          if (job.plan.queryCriteria) job.plan.queryCriteria = cleanCriteria(job.plan.queryCriteria);
          state = buildPlanState();
          pagesSinceCheck = 0;
          nextCheckAt = 1;
          const cert = await checkCertifiedTarget();
          if (cert) return cert;
          emitStatus('running');
          if (!state.heap.size) break;
        }
        if (requestsUsed >= job.plan.maxRequests || Date.now() - startedAt >= job.plan.maxMs) {
          if (eventsSinceFlush > 0 && cacheConsumerReady) {
            await flushNativeCache(job as { owner: string }, () => check(job));
            eventsSinceFlush = 0;
            bytesSinceFlush = 0;
          }
          const watermark = state.heap.peek()?.frontier || 0;
          return {
            state: 'paused',
            reason: 'budget',
            watermark,
            searchedRooms: state.searchedRooms,
            totalRooms: state.totalRooms,
            inaccessibleCount: state.inaccessibleCount,
            unreadableCount: state.unreadableCount,
            requestsUsed
          };
        }

        const item = state.heap.pop()!;
        const { st, parent } = item;
        st.queuedScopes.delete(parent);
        st.activeScopes = Math.max(0, st.activeScopes - 1);
        if (st.inaccessible) continue;
        const prog = parent
          ? computeThreadProgress(st, parent, st.threads.get(parent) || {}, job.plan.start)
          : computeMainProgress(st, job.plan.start);
        if (prog.done) {
          if (st.activeScopes === 0) state.searchedRooms++;
          continue;
        }

        const params: Record<string, unknown> = { dir: 'b', before: 100, include: 'timeline' };
        if (parent) params.parent = parent;
        if (prog.cursor !== null && prog.cursor! >= 0) params.seq = String(prog.cursor);

        let data: { events?: MatrixRawEvent[] };
        try {
          requestsUsed++;
          data = await retryRead(
            () =>
              ctx.client.http.authedRequest<{ events?: MatrixRawEvent[] }>(
                'GET',
                '/rooms/' + encodeURIComponent(st.roomId) + '/events',
                params
              ),
            job
          );
        } catch (error) {
          const httpStatus = Number(
            (error as BridgeProblemError)?.httpStatus ||
              (error as BridgeProblemError)?.status ||
              (error as BridgeProblemError)?.response?.status
          );
          if (httpStatus === 403 || httpStatus === 404) {
            if (!st.inaccessible) {
              st.inaccessible = true;
              state.inaccessibleCount++;
            }
            await storeControl(
              'mark-inaccessible',
              owner,
              { roomId: st.roomId, status: httpStatus },
              job
            ).catch(() => {});
            emitStatus('running');
            continue;
          }
          if ((error as Error)?.name === 'AbortError') throw error;
          // Repeated 5xx or connection failure: pause cleanly preserving persisted spans.
          if (eventsSinceFlush > 0 && cacheConsumerReady)
            await flushNativeCache(job as { owner: string }, () => check(job)).catch(() => {});
          const watermark = Math.max(item.frontier || 0, state.heap.peek()?.frontier || 0);
          return {
            state: 'paused',
            reason: 'error',
            error: (error as BridgeProblemError).rcsMessage || (error as Error).message,
            watermark,
            searchedRooms: state.searchedRooms,
            totalRooms: state.totalRooms,
            inaccessibleCount: state.inaccessibleCount,
            unreadableCount: state.unreadableCount,
            requestsUsed
          };
        }

        check(job);
        const events = Array.isArray(data?.events) ? data.events : [];
        rememberMembers(events as RawStateEvent[], ctx);
        const values = events.map(sequence).filter((v): v is number => v !== null);
        // Check for unknown event types & newly discovered/updated threads.
        const hadUnknown = st.unknownCount > 0;
        let pageUnknown = 0;
        const touchedThreads: string[] = [];
        for (const ev of events) {
          if (
            ev?.event_id &&
            !ev.event_id.startsWith('~') &&
            ev.type &&
            ev.state_key === undefined &&
            ![
              'm.room.message',
              'm.sticker',
              'm.room.redaction',
              'm.room.create',
              'm.room.member',
              'm.room.join_rules',
              'm.room.power_levels',
              'm.room.history_visibility',
              'm.room.name',
              'm.room.topic',
              'm.room.avatar',
              'm.room.canonical_alias',
              'm.room.tombstone',
              'm.room.pinned_events',
              'm.room.encryption',
              'm.room.guest_access',
              'm.room.server_acl',
              'm.room.third_party_invite',
              'm.reaction',
              'm.receipt',
              'm.typing',
              'm.fully_read',
              'm.call.invite',
              'm.call.answer',
              'm.call.hangup',
              'm.call.candidates',
              'com.reddit.chat.type',
              'com.reddit.chat.settings',
              'com.reddit.chat.pinned',
              'com.reddit.chat.read_receipt',
              'com.reddit.room.settings'
            ].includes(ev.type)
          ) {
            st.unknownCount++;
            pageUnknown++;
          }
          const tMeta = ev?.unsigned?.['m.relations']?.['m.thread'];
          const tCount = tMeta?.count;
          if (tCount! > 0 && ev.seq_id !== undefined) {
            const tp = String(ev.seq_id);
            const prevT = st.threads.get(tp);
            const latestTs = Math.max(
              Number.isFinite(tMeta?.latest_event?.origin_server_ts)
                ? tMeta!.latest_event!.origin_server_ts!
                : 0,
              prevT?.latestTs || 0
            );
            const rootTs =
              (Number.isFinite(ev.origin_server_ts) ? ev.origin_server_ts! : 0) || prevT?.rootTs || 0;
            if (!prevT || prevT.count !== tCount || latestTs > (prevT.latestTs || 0)) {
              st.threads.set(tp, {
                root: ev.event_id,
                count: tCount!,
                dirty: !prevT || prevT.count !== tCount ? true : Boolean(prevT.dirty),
                latestTs,
                rootTs
              });
              touchedThreads.push(tp);
            }
          }
        }
        if (!hadUnknown && st.unknownCount > 0) state.unreadableCount++;
        const oldest = values.length ? Math.min(...values) : 0;
        const newest = values.length ? Math.max(...values) : prog.cursor !== null ? prog.cursor! : 0;
        const reqHi =
          prog.cursor !== null
            ? prog.cursor!
            : !parent && prog.needsHead && st.headSeq !== null
              ? Math.max(newest, st.headSeq)
              : newest;
        const msgDated = events.filter(
          (e) =>
            ['m.room.message', 'm.sticker'].includes(e.type) &&
            Number.isFinite(e.origin_server_ts) &&
            e.origin_server_ts! > 0
        );
        const datedEvs = (
          msgDated.length
            ? msgDated
            : events.filter((e) => Number.isFinite(e.origin_server_ts) && e.origin_server_ts! > 0)
        )
          .slice()
          .sort((a, b) => (sequence(a) ?? 0) - (sequence(b) ?? 0));
        const tLo = datedEvs.length ? Math.min(...datedEvs.map((e) => e.origin_server_ts!)) : 0;
        const tHi = datedEvs.length ? Math.max(...datedEvs.map((e) => e.origin_server_ts!)) : 0;
        // Detect both intra-page and inter-page non-monotonic timestamps so we never stop early or over-certify an out-of-order room.
        if (!parent) {
          for (let i = 1; i < datedEvs.length; i++)
            if (datedEvs[i].origin_server_ts! + SKEW_MS < datedEvs[i - 1].origin_server_ts!) {
              st.dateOrderUnsafe = true;
              break;
            }
          if (!prog.needsHead && prog.top && prog.top.tLo > 0 && tHi > prog.top.tLo + SKEW_MS)
            st.dateOrderUnsafe = true;
        }
        const overlapLegacy = Boolean(
          !parent &&
            st.legacyComplete &&
            st.legacyLatestId &&
            events.some((e) => e.event_id === st.legacyLatestId)
        );
        const touchesTop = Boolean(prog.top && (!events.length || oldest <= prog.top.hi + 1));
        const hasCreate = !parent && events.some((e) => e?.type === 'm.room.create');
        const bottom = Boolean(
          !events.length || oldest === 0 || hasCreate || (touchesTop && prog.top!.bottom) || overlapLegacy
        );

        const spanMeta: SpanMeta = {
          p: parent,
          lo: overlapLegacy ? 0 : touchesTop ? Math.min(oldest, prog.top!.lo) : oldest,
          hi: Math.max(reqHi, newest),
          tLo,
          tHi,
          bottom,
          src: 'backfill',
          ...(overlapLegacy ? { overlapLegacy: true } : {}),
          ...(pageUnknown ? { unknownDelta: pageUnknown } : {})
        };
        const sent = publishCache(ctx, st.roomId, events, 'backfill', undefined, [], spanMeta);
        if (sent) {
          eventsSinceFlush += Math.max(1, sent.events);
          bytesSinceFlush += sent.bytes;
        }

        // Update local room span state.
        st.spans.set(parent, mergeLocalSpan(st.spans.get(parent) || [], spanMeta));
        if (overlapLegacy) st.legacyComplete = false;
        if (!parent) {
          if (prog.needsHead && !touchesTop && !bottom && oldest > 0) st.headCursor = oldest - 1;
          else st.headCursor = null;
          if (st.headSeq === null || newest > st.headSeq) st.headSeq = newest;
        } else if (st.threads.has(parent) && (prog.cursor === null || bottom)) {
          st.threads.set(parent, { ...st.threads.get(parent)!, dirty: false });
        }

        // Backpressure: flush to worker every 200 events or 512 KB so page memory stays flat.
        if (cacheConsumerReady && (eventsSinceFlush >= 200 || bytesSinceFlush >= 512 * 1024)) {
          await flushNativeCache(job as { owner: string }, () => check(job));
          eventsSinceFlush = 0;
          bytesSinceFlush = 0;
        }

        if (job.retargeted) {
          job.retargeted = false;
          if (job.plan.queryCriteria) job.plan.queryCriteria = cleanCriteria(job.plan.queryCriteria);
          state = buildPlanState();
          pagesSinceCheck = 0;
          nextCheckAt = 1;
        } else {
          // Queue any newly discovered/dirty threads directly into the watermark heap.
          for (const tp of touchedThreads) {
            if (st.queuedScopes.has(tp)) continue;
            const tProg = computeThreadProgress(st, tp, st.threads.get(tp)!, job.plan.start);
            if (!tProg.done) {
              st.activeScopes++;
              st.queuedScopes.add(tp);
              state.heap.push({ st, parent: tp, frontier: tProg.frontier });
            }
          }
          const nextProg = parent
            ? computeThreadProgress(st, parent, st.threads.get(parent) || {}, job.plan.start)
            : computeMainProgress(st, job.plan.start);
          if (!nextProg.done) {
            st.activeScopes++;
            st.queuedScopes.add(parent);
            state.heap.push({ st, parent, frontier: nextProg.frontier });
          }
          if (st.activeScopes === 0) state.searchedRooms++;
        }

        pagesSinceCheck++;
        if (job.plan.targetMatches > 0 && pagesSinceCheck >= nextCheckAt) {
          pagesSinceCheck = 0;
          nextCheckAt = Math.min(6, nextCheckAt === 1 && requestsUsed < 3 ? 1 : nextCheckAt * 2);
          const cert = await checkCertifiedTarget();
          if (cert) return cert;
        }
        emitStatus('running');
      }

      if (eventsSinceFlush > 0 && cacheConsumerReady)
        await flushNativeCache(job as { owner: string }, () => check(job));
      const partial = state.inaccessibleCount > 0 || state.unreadableCount > 0 || !headsChecked;
      const finalState = partial
        ? 'partial'
        : Number.isFinite(job.plan.start)
          ? 'window-complete'
          : 'complete';
      return {
        state: finalState,
        watermark: 0,
        searchedRooms: state.searchedRooms,
        totalRooms: state.totalRooms,
        inaccessibleCount: state.inaccessibleCount,
        unreadableCount: state.unreadableCount,
        requestsUsed
      };
    } finally {
      clearInterval(leaseTimer!);
      await releaseBackfillLease(job);
    }
  }
  document.addEventListener('rcs-message-cache-reset', (event) => {
    let value: { owner?: string };
    try {
      value = JSON.parse(event.detail);
    } catch {
      return;
    }
    const owner = value?.owner,
      client = lastWatchedClient?.deref();
    if (!owner || owner !== knownOwner || (client && client.getUserId?.() !== owner)) return;
    captureSignatures.clear();
    capturedIdentities.clear();
    capturedCoverage.clear();
    histories.clear();
    backfillFreshnessAt.delete(owner);
    if (nativeCapture) {
      // Clear cancels pre-clear snapshot jobs. Existing tails form the baseline;
      // unchanged syncs must not immediately refill data the user just cleared.
      nativeCapture = {
        ...watchBinding!,
        pending: new Map(),
        snapshots: new Map(),
        task: null,
        recovery: null,
        incomplete: false,
        missing: new Set()
      };
    }
    if (!client) return;
    // A reconnect of the same native client must honor the clear too, without
    // keeping its event objects alive while its host is detached.
    const rooms = new Map<string, WeakOrDirectEventRef[]>();
    for (const room of client.getRooms?.() || [])
      try {
        const refs = nativeRoomEvents(room)!.map((event) => weakEventRef(nativeEventRef(event)));
        nativeCapture?.snapshots.set(room.roomId, refs);
        if (refs.length) rooms.set(room.roomId, refs);
      } catch {}
    clearBaselines.set(client, { owner, rooms });
  });
  document.addEventListener('rcs-message-cache-rejected', (event) => {
    let value: {
      owner?: string;
      id?: string;
      roomId?: string;
      events?: { roomId?: string; id?: string; sender?: string }[];
      identities?: string[];
    };
    try {
      value = JSON.parse(event.detail);
    } catch {
      return;
    }
    const state = nativeCapture;
    if (
      !state ||
      value?.owner !== state.owner ||
      !liveClient() ||
      typeof value.id !== 'string' ||
      !Array.isArray(value.events)
    )
      return;
    const rooms = new Set(value.roomId ? [value.roomId] : []),
      wanted = new Map<string, Set<string>>();
    for (const item of value.events) {
      if (typeof item.roomId !== 'string' || typeof item.id !== 'string') continue;
      rooms.add(item.roomId);
      if (!wanted.has(item.roomId)) wanted.set(item.roomId, new Set());
      wanted.get(item.roomId)!.add(item.id);
      state.missing.add(item.roomId + '\n' + item.id);
      captureSignatures.delete(item.roomId + '\n' + item.id);
      if (item.sender) capturedIdentities.delete(item.sender);
    }
    const identities = Array.isArray(value.identities) ? value.identities : [];
    for (const id of identities) capturedIdentities.delete(id);
    for (let i = 0; i < identities.length; i += 200)
      state.pending.set('identity-recovery:' + i, { identities: identities.slice(i, i + 200) });
    state.recovery = value.id;
    for (const id of rooms) {
      capturedCoverage.delete(id);
      const native = state.client.getRoom?.(id),
        history = histories.get(state.owner, id, false) as HistoryRoomState | undefined;
      const add = (key: string, source: { history?: HistoryRoomState; native?: MatrixRoom }) => {
        const before = state.pending.get(key)?.wanted,
          ids = wanted.get(id);
        state.pending.set(key, {
          ...source,
          roomId: id,
          force: true,
          ...(ids?.size ? { wanted: new Set([...(before || []), ...ids]) } : {})
        });
      };
      if (history?.owner === state.owner) add('history-recovery:' + id, { history });
      if (native) add('native-recovery:' + id, { native });
      if (!native && history?.owner !== state.owner) state.incomplete = true;
    }
    state.failed = false;
    runNativeCapture(state);
  });
  // While a native client is attached, only validate the host and check its cache readiness.
  // A connecting native component wakes discovery; the heartbeat covers delayed hydration.
  let chatSeen = false,
    observeTicks = 1,
    skipTicks = 0,
    discoveryTimer: ReturnType<typeof setInterval> | number = 0,
    discoveryUntil = 0,
    discoveryQueued = false;
  const observeNativeClient = (discover = false) => {
    let present = false,
      steady = false;
    try {
      const client = liveClient();
      if (!client && watchedClient) detachNativeClient();
      if (client && (!discover || watchedHost?.isConnected)) {
        present = true;
        steady = Boolean(watchedHost?.isConnected);
        announceNativeCache(watchBinding!);
      } else {
        const ctx = context();
        present = Boolean(ctx.matrix) || Boolean(client);
        if (ctx.client?.getUserId?.()) {
          watchDirectory(ctx as BridgeContext);
          announceNativeCache(ctx as BridgeContext);
          steady = Boolean(watchedHost?.isConnected);
        }
      }
    } catch {
      /* Native discovery is optional and fail open. */
    }
    // Back off once attached or absent; disconnectedCallback/connectedCallback wake discovery immediately.
    observeTicks = present && !steady ? 1 : Math.min(observeTicks * 2, 20);
    skipTicks = observeTicks - 1;
  };
  // The matrix lifecycle wakes discovery. Only a connecting or attached chat
  // gets a heartbeat. Keep a short window for the client's delayed hydration.
  function tickDiscovery() {
    if (!document.hidden) {
      if (skipTicks > 0) skipTicks--;
      else observeNativeClient();
    }
    if (!watchedHost?.isConnected && !matrixHint?.deref()?.isConnected && Date.now() >= discoveryUntil) {
      clearInterval(discoveryTimer);
      discoveryTimer = 0;
    }
  }
  function wakeDiscovery() {
    discoveryUntil = Date.now() + 4500;
    observeTicks = 1;
    skipTicks = 0;
    if (discoveryQueued) return;
    discoveryQueued = true;
    setTimeout(() => {
      discoveryQueued = false;
      observeNativeClient(true);
      if (!document.hidden) discoveryTimer ||= setInterval(tickDiscovery, 1500);
    }, 0);
  }
  const noteChat = (name: string, host: RsHostElement) => {
    if (name === 'rs-matrix-client') matrixHint = new WeakRef(host);
    if (!chatSeen || name === 'rs-app' || name === 'rs-matrix-client') {
      chatSeen = true;
      document.dispatchEvent(new CustomEvent('rcs-chat-present'));
      wakeDiscovery();
    }
  };
  interface RsCustomElementProto {
    connectedCallback?: (...args: unknown[]) => unknown;
    disconnectedCallback?: (...args: unknown[]) => unknown;
    __rcsChatSeen?: boolean;
  }
  if ((globalThis.customElements as CustomElementRegistry | undefined)?.define) {
    const define = customElements.define;
    customElements.define = function (name, constructor, ...args) {
      try {
        const proto = name.startsWith('rs-') && (constructor?.prototype as RsCustomElementProto | undefined),
          original = proto && proto.connectedCallback;
        if (typeof original === 'function' && !Object.hasOwn(proto as object, '__rcsChatSeen')) {
          Object.defineProperty(proto, '__rcsChatSeen', { value: true });
          (proto as RsCustomElementProto).connectedCallback = function (
            this: RsHostElement,
            ...args: unknown[]
          ) {
            noteChat(name, this);
            return original.apply(this, args);
          };
        }
        if (name === 'rs-matrix-client' && proto) {
          const disconnected = proto.disconnectedCallback;
          proto.disconnectedCallback = function (this: RsHostElement, ...args: unknown[]) {
            if (this === watchedHost)
              queueMicrotask(() => {
                if (this === watchedHost && !this.isConnected) observeNativeClient();
              });
            return disconnected?.apply(this, args);
          };
        }
      } catch {
        /* Never block Reddit's own component registration. */
      }
      return define.call(this, name, constructor, ...args);
    };
  }
  if (
    document.querySelector('rs-app, rs-matrix-client') ||
    globalThis.customElements?.get('rs-matrix-client') ||
    /^\/chat(?:\/|$)/.test(location.pathname)
  )
    wakeDiscovery();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      clearInterval(discoveryTimer);
      discoveryTimer = 0;
    } else if (chatSeen || watchedHost) wakeDiscovery();
  });
  document.addEventListener('rcs-chat-starting', () => {
    if (!liveClient()) observeNativeClient(true);
    wakeDiscovery();
  });
  document.addEventListener(requestEvent, async (event) => {
    let request: BridgeRequest;
    try {
      request = JSON.parse(event.detail);
    } catch {
      return;
    }
    if (
      !request ||
      typeof request.channel !== 'string' ||
      typeof request.id !== 'string' ||
      request.channel.length > 100 ||
      request.id.length > 100
    )
      return;
    const key = `${request.channel}:${request.id}`;
    if (request.method === 'cancel') {
      const job = running.get(key);
      if (job) {
        job.cancelled = true;
        releaseBackfillLease(job);
      }
      return;
    }
    if (request.method === 'history-range') {
      const job = running.get(key);
      if (job) {
        try {
          historyDateStart(request.dates);
          historyDateEnd(request.dates);
          job.requestedDates = request.dates || {};
        } catch {}
      }
      return;
    }
    if (request.method === 'backfill-retarget') {
      const job = running.get(key);
      if (job && request.plan) {
        job.plan = {
          ...job.plan!,
          roomIds: Array.isArray(request.plan.roomIds)
            ? request.plan.roomIds.filter((id) => typeof id === 'string' && id && id.length <= 1000)
            : null,
          excludeRoomIds: Array.isArray(request.plan.excludeRoomIds)
            ? request.plan.excludeRoomIds.filter((id) => typeof id === 'string' && id && id.length <= 1000)
            : null,
          start: Number.isFinite(request.plan.start) ? request.plan.start! : -Infinity,
          end: Number.isFinite(request.plan.end) ? request.plan.end! : Infinity,
          targetMatches:
            Number.isInteger(request.plan.targetMatches) &&
            request.plan.targetMatches! > 0 &&
            request.plan.targetMatches! <= 100000
              ? request.plan.targetMatches!
              : 0,
          ...(request.plan.queryCriteria !== undefined
            ? { queryCriteria: request.plan.queryCriteria as QueryCriteria | null }
            : {})
        };
        job.retargeted = true;
      }
      return;
    }
    if (
      ![
        'identity-context',
        'identity-snapshot',
        'cache-native-history',
        'directory-context',
        'prime-directory',
        'conversations',
        'activity',
        'history',
        'backfill',
        'latest',
        'open',
        'jump',
        'native-bindings',
        'classify-accounts'
      ].includes(request.method!)
    )
      return;
    if (
      request.method === 'latest' &&
      (!Array.isArray(request.roomIds) ||
        !request.roomIds.length ||
        request.roomIds.length > 20 ||
        request.roomIds.some((id) => typeof id !== 'string' || !id || id.length > 1000))
    )
      return;
    if (
      ['history', 'open', 'jump'].includes(request.method!) &&
      (typeof request.roomId !== 'string' || request.roomId.length > 1000)
    )
      return;
    if (
      request.knownIds &&
      (!Array.isArray(request.knownIds) ||
        request.knownIds.some((id) => typeof id !== 'string' || id.length > 1000))
    )
      return;
    if (request.method === 'jump' && (typeof request.eventId !== 'string' || request.eventId.length > 1000))
      return;
    // latest fills previews of rows on screen: interactive, so a running older-messages search (background) can't starve it.
    const job: BridgeJob = {
      cancelled: false,
      stage: 'connection',
      request,
      priority: ['history', 'open', 'jump', 'latest'].includes(request.method!) ? 'interactive' : 'background'
    };
    running.set(key, job);
    try {
      if (request.method === 'jump' && request.eventId!.startsWith('~'))
        throw problem(
          'This result has a temporary Reddit message ID. Open the conversation to check its send status.'
        );
      if (['identity-context', 'identity-snapshot', 'cache-native-history'].includes(request.method!)) {
        const quick = request.method === 'identity-context' && liveClient();
        const ctx: BridgeContext = quick ? { client: quick } : await identityReady(job),
          owner = ctx.client.getUserId();
        if (!quick) watchDirectory(ctx);
        if (request.method === 'cache-native-history') {
          if (request.owner && request.owner !== owner)
            throw problem('Reddit account changed. Please retry.');
          job.binding = watchBinding;
          job.owner = owner;
          job.stage = 'Reddit’s local message cache';
          emit(request, { result: await importNativeHistory(ctx, job) });
          return;
        }
        if (request.method === 'identity-snapshot') {
          if (request.owner !== owner) throw problem('Reddit account changed. Please retry.');
          primeCache(ctx, request);
          RCSNativeIdentities!.update(
            ctx as unknown as Parameters<NonNullable<typeof RCSNativeIdentities>['update']>[0],
            request as Parameters<NonNullable<typeof RCSNativeIdentities>['update']>[1]
          );
        }
        // Use only profile data already present in Reddit's native client. The
        // account can have no saved messages yet, and its current avatar should
        // win over an older retained membership/profile snapshot.
        let avatar = '';
        try {
          const person = historyIdentity(ctx, owner);
          avatar = safeImage(ctx.client.getUser?.(owner)?.avatarUrl, ctx.client) || person.avatar;
        } catch {
          /* Profile changes must not block authenticated cache reads. */
        }
        emit(request, { result: { owner, selfIdentity: { id: owner, name: 'You', self: true, avatar } } });
        return;
      }
      const ctx = await ready(job, { navigation: ['open', 'jump'].includes(request.method!) });
      const owner = ctx.client.getUserId();
      let result: unknown;
      watchDirectory(ctx);
      job.binding = watchBinding;
      job.owner = owner;
      if (request.method === 'directory-context') result = directoryContext(ctx);
      else if (request.method === 'native-bindings') result = nativeBindings(ctx, request);
      else if (request.method === 'classify-accounts') result = queueClassification(ctx, request);
      else if (request.method === 'activity') result = await activity(ctx, job, request);
      else if (request.method === 'prime-directory') {
        result = primeCache(ctx, request);
      } else if (request.method === 'conversations') result = await conversations(ctx, job, request);
      else if (request.method === 'history') result = await history(ctx, job, request.roomId!, request);
      else if (request.method === 'backfill') result = await backfill(ctx, job, request);
      else if (request.method === 'latest') result = await latest(ctx, job, request);
      else {
        job.stage = 'navigation';
        await prepareNavigation(ctx, job, request.roomId!);
        if (
          request.method === 'jump' &&
          typeof ctx.client.fetchRoomEvent === 'function' &&
          (typeof ctx.client.getRoom !== 'function' || ctx.client.getRoom(request.roomId!)) &&
          !nativeEventLoaded(ctx, request.roomId!, request.eventId!)
        ) {
          // Reddit's exact-event loader hydrates the native timeline around the
          // selected event. Route changes alone can resolve before that load
          // fails, leaving the search UI reporting a jump that never happened.
          job.stage = 'selected message';
          emit(request, { progress: { label: 'Opening message…' } });
          await retryRead(() => ctx.client.fetchRoomEvent!(request.roomId!, request.eventId!), job);
          check(job);
        }
        check(job);
        const route = `/room/${encodeURIComponent(request.roomId!)}${request.method === 'jump' ? `/event/${encodeURIComponent(request.eventId!)}${request.thread ? '/thread' : ''}` : ''}`;
        await ctx.history!.navigate!(route);
        result = { route };
      }
      check(job);
      if (ctx.client.getUserId() !== owner) throw problem('Reddit account changed. Please retry.');
      emit(request, { result, ...(job.historyMeta ? { historyMeta: job.historyMeta } : {}) });
    } catch (error) {
      const status = Number((error as BridgeProblemError).httpStatus || (error as BridgeProblemError).status);
      const code =
        typeof (error as BridgeProblemError).errcode === 'string' &&
        /^[A-Z_]{1,60}$/.test((error as BridgeProblemError).errcode!)
          ? (error as BridgeProblemError).errcode
          : '';
      const detail =
        Number.isInteger(status) && status > 0
          ? `HTTP ${status}${code ? ` ${code}` : ''}`
          : (error as Error).name === 'TypeError'
            ? 'client interface unavailable'
            : '';
      emit(request, {
        error:
          (error as Error).name === 'AbortError'
            ? 'Search cancelled'
            : (error as BridgeProblemError).rcsMessage ||
              `Unable to load ${job.stage}${detail ? ` (${detail})` : ''}. Please retry.`,
        cancelled: (error as Error).name === 'AbortError'
      });
    } finally {
      running.delete(key);
    }
  });
})();
