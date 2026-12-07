/* Reddit chat DOM and native-client discovery: hosts, roots and identity stamping. */
import { env } from './state';
import type {
  BridgeContext,
  BridgeRequest,
  MatrixClient,
  MatrixEventWrapper,
  MatrixRawEvent,
  RawBridgeContext,
  RsHistoryHost,
  RsHostElement
} from './types';

// Walk element children directly instead of querySelectorAll('*') to avoid Oilpan NodeList churn.
type BridgeRoot = Element | ShadowRoot;

// The watched client while its own element is still on the page: identity reads need nothing else, so they skip
// the full scan of Reddit's chat (every element and shadow root), which ran twice per saved-data read.
export function liveClient() {
  const host = env.watchedHost,
    client = env.watchedClient;
  return client &&
    host?.isConnected &&
    host.client === client &&
    client.getUserId?.() === env.watchedOwner &&
    env.watchedOwner
    ? client
    : null;
}
const userHostTags = new Set([
  'rs-rooms-nav-room',
  'rs-room',
  'rs-room-info',
  'rs-timeline-event',
  'rs-room-settings'
]);
export function descendants(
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
export function context(): RawBridgeContext {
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
  const connectedMatrix = env.matrixHint?.deref();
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
export function stampNativeEvent(host: RsHostElement, client: MatrixClient | null = liveClient()) {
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
export function nativeBindings(ctx: BridgeContext, request: BridgeRequest) {
  RCSNativeIdentities!.update(
    ctx as unknown as Parameters<NonNullable<typeof RCSNativeIdentities>['update']>[0],
    request as Parameters<NonNullable<typeof RCSNativeIdentities>['update']>[1]
  );
  const attribute = (element: Element, key: string, value: string | null | undefined) => {
    if (value && element.getAttribute(key) !== value) element.setAttribute(key, value);
    else if (!value) element.removeAttribute(key);
  };
  const rows = ctx.rsHosts
    ? ctx.rsHosts.filter((el) => el.localName === 'rs-rooms-nav-room' || el.localName === 'rs-room-list-item')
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
      room.roomId || room.roomController?.roomId || room.getAttribute('room-id') || room.getAttribute('room')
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
