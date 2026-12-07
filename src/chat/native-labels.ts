/* Presentation only. Stable room/sender bindings come from the native client. */

type LabelRoot = Element | ShadowRoot;
type SvgPart = [tag: string, attributes: [name: string, value: string][]];

interface NativeLabelsAdapter {
  selectors: {
    row: string;
    room: string;
    header: string;
    introduction: string;
    message: string;
    list: string;
    name: string;
    author: string;
  };
  roots(root: Element): LabelRoot[];
  chatRoots(): LabelRoot[];
  structuralChatRoots(roots?: LabelRoot[]): LabelRoot[];
  query(selector: string, root: Element): Element | null;
  queryAll(selector: string, root: Element): Element[];
  visible(element: Element): boolean;
  roomKey(element: Element): string;
  conversation(element: Element): { id: string };
  message(element: Element): { id: string };
  messageIdentity(element: Element): { id: string; sender?: string; bound: boolean };
}

interface DirectoryPerson {
  id: string;
  name: string;
  avatar?: string;
  accountUnavailable?: boolean;
  historicalName?: boolean;
  accountState?: string;
}

interface DirectoryRoom {
  id: string;
  name: string;
  type?: string;
  avatar?: string;
  identities?: DirectoryPerson[];
  accountUnavailable?: boolean;
  historicalName?: boolean;
  accountState?: string;
  participantIds?: string[];
}

interface LabelIndex {
  rooms: ReadonlyMap<string, ReadonlyMap<string, { sender?: string }>>;
}

interface AccountMarker {
  kind: string;
  label: string;
  title: string;
  path: string;
}

interface TextPatch {
  node: Text;
  original: string;
  replacement: string;
}

interface AttributePatch {
  original: string | null;
  replacement: string;
}

interface LabelScope {
  text: Map<Text, TextPatch>;
  attributes: Map<Element, Map<string, AttributePatch>>;
  badge: HTMLSpanElement | null;
  person?: string;
}

interface IdentifiedPeople {
  people: Map<string, DirectoryPerson>;
  rooms: Map<string, DirectoryPerson>;
}

interface BindingsPayload {
  owner?: string;
  people: { id: string; name: string; avatar: string }[];
  rooms: { id: string; person: string }[];
  restoring: boolean;
}

type LabelDirectory = NonNullable<typeof RCSDirectory> & {
  classify?(source: 'native', ids: string[]): void;
};

declare var RCSAdapter: NativeLabelsAdapter;
declare var RCSDirectoryModel:
  | { accountMarker?(state?: string, historical?: boolean): AccountMarker }
  | undefined;
declare var RCSData:
  | { request(action: 'native-bindings', payload: BindingsPayload): { promise: Promise<{ owner?: string }> } }
  | undefined;
declare var RCSNativeLabels:
  | Readonly<{
      update(
        directory: ReadonlyMap<string, DirectoryRoom>,
        index: LabelIndex,
        owner?: string,
        restoring?: boolean,
        roots?: LabelRoot[]
      ): Promise<void>;
      clear(): void;
      mutations(records: MutationRecord[]): void;
      invalidate(): void;
      queue(scope?: Element | null): void;
      prune(): void;
    }>
  | undefined;

(() => {
  if ((globalThis.window as (Window & { credentialless?: boolean }) | undefined)?.credentialless === true)
    return;
  // Parse once, then rebuild allowed icon geometry only: no scripts, events, references or URL paints.
  const safeSvgParts = new Map<string, SvgPart[]>();
  function appendSvgParts(target: SVGSVGElement, markup: unknown) {
    if (typeof markup !== 'string' || markup.length > 20000) return;
    let parts = safeSvgParts.get(markup);
    if (!parts) {
      const parsed = new DOMParser().parseFromString(
        '<svg xmlns="http://www.w3.org/2000/svg">' + markup + '</svg>',
        'image/svg+xml'
      );
      if (parsed.querySelector('parsererror')) return;
      const shapes = new Set(['path', 'circle', 'rect', 'ellipse', 'line', 'polyline', 'polygon']),
        numbers = new Set([
          'x',
          'y',
          'x1',
          'x2',
          'y1',
          'y2',
          'cx',
          'cy',
          'r',
          'rx',
          'ry',
          'width',
          'height',
          'stroke-width',
          'opacity'
        ]);
      parts = [];
      for (const source of parsed.documentElement.children) {
        if (!shapes.has(source.localName)) continue;
        const attrs: [string, string][] = [];
        for (const { name, value } of source.attributes) {
          const safe =
            name === 'd'
              ? /^[MmZzLlHhVvCcSsQqTtAaEe0-9.,+\-\s]+$/.test(value)
              : name === 'points'
                ? /^[0-9eE.,+\-\s]+$/.test(value)
                : numbers.has(name)
                  ? /^[+\-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+\-]?\d+)?$/.test(value)
                  : ['fill', 'stroke'].includes(name)
                    ? /^(?:none|currentColor|#[0-9a-f]{3,8})$/i.test(value)
                    : ['fill-rule', 'clip-rule'].includes(name)
                      ? /^(?:nonzero|evenodd)$/.test(value)
                      : name === 'stroke-linecap'
                        ? /^(?:butt|round|square)$/.test(value)
                        : name === 'stroke-linejoin'
                          ? /^(?:miter|round|bevel)$/.test(value)
                          : false;
          if (safe) attrs.push([name, value]);
        }
        parts.push([source.localName, attrs]);
      }
      if (safeSvgParts.size >= 64) safeSvgParts.delete(safeSvgParts.keys().next().value!);
      safeSvgParts.set(markup, parts);
    }
    for (const [tag, attrs] of parts) {
      const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
      for (const [name, value] of attrs) node.setAttribute(name, value);
      target.append(node);
    }
  }
  const A = RCSAdapter;
  const scopes = new Map<Element, LabelScope>(),
    pending = new Set<Element>(),
    classificationScopes = new Map<Element, string>();
  const { row, room, header, introduction, message } = A.selectors;
  const units = [row, room, header, introduction, message].join(', ');
  const chatShell = 'rs-app, reddit-chat-host, #resizable, ' + A.selectors.list;
  let refreshAll = true,
    directoryDirty = true,
    rootsSeen: WeakSet<LabelRoot> = new WeakSet(),
    boundPayload = '',
    identities: IdentifiedPeople | null = null,
    wasActive = false;
  let requestedOwner: string | undefined, requestedRestoring: boolean | undefined;
  function scoped(scope: Element) {
    let state = scopes.get(scope);
    if (!state) {
      state = { text: new Map(), attributes: new Map(), badge: null };
      scopes.set(scope, state);
    }
    return state;
  }
  let generation = 0,
    inFlight: Promise<void> | null = null;
  const placeholders = new Set(['[deleted]', 'Someone']);
  const previewSelector = '.last-message,.preview,[data-testid="last-message"]',
    iconSize = 14;
  const svgNS = 'http://www.w3.org/2000/svg';
  // Deleted, banned or merely unavailable: one compact, labelled icon. Wording and glyphs live in the directory model.
  function describe(person: DirectoryPerson) {
    return (
      globalThis.RCSDirectoryModel?.accountMarker?.(person.accountState, person.historicalName) || {
        kind: 'unavailable',
        label: 'Unavailable account',
        title: 'Unavailable account · Retained username',
        path: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 12-7m1 3 5 5m0-5-5 5"/>'
      }
    );
  }
  function buildBadge(person: DirectoryPerson) {
    const marker = describe(person),
      badge = document.createElement('span');
    badge.setAttribute('data-rcs-ui', 'identity-status');
    badge.dataset.kind = marker.kind;
    badge.setAttribute('role', 'img');
    badge.setAttribute('aria-label', marker.label);
    badge.title = marker.title;
    const icon = document.createElementNS(svgNS, 'svg');
    for (const [key, value] of Object.entries({
      viewBox: '0 0 24 24',
      width: iconSize,
      height: iconSize,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.8,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true'
    }))
      icon.setAttribute(key, value as string);
    appendSvgParts(icon, marker.path);
    badge.append(icon);
    badge.style.cssText =
      'display:inline-flex;align-items:center;justify-content:center;flex:none;width:' +
      iconSize +
      'px;height:' +
      iconSize +
      'px;color:var(--color-neutral-content-weak,#829198);line-height:0;';
    return badge;
  }
  // The icon lives on the row's meta line, right-aligned. In a flex line it is one more item that pushes itself to
  // the end; otherwise it floats over the row's right edge, leaving the row's own box (and its height) untouched.
  function placeInRow(scope: Element, badge: HTMLSpanElement, person: DirectoryPerson) {
    const preview = A.query(previewSelector, scope),
      line = preview?.parentElement,
      flex = line && /flex/.test(getComputedStyle(line).display);
    if (flex) {
      badge.style.marginInlineStart = 'auto';
      badge.style.position = '';
      badge.style.top = badge.style.insetInlineEnd = '';
      if (preview!.nextSibling !== badge) preview!.after(badge);
      return;
    }
    const frame = A.query('.container,a', scope) || scope,
      anchor = preview || A.query(A.selectors.name, scope) || frame;
    if (getComputedStyle(frame).position === 'static')
      setAttribute(scope, frame, 'style', (frame.getAttribute('style') || '') + ';position:relative;');
    const box = anchor.getBoundingClientRect(),
      outer = frame.getBoundingClientRect();
    badge.style.position = 'absolute';
    badge.style.insetInlineEnd = '12px';
    badge.style.margin = '0';
    badge.style.top = Math.max(0, Math.round(box.top - outer.top + (box.height - iconSize) / 2)) + 'px';
    // Keep the preview's text clear of the icon without changing its box.
    if (preview && !patchedPadding(scope, preview))
      setAttribute(
        scope,
        preview,
        'style',
        (preview.getAttribute('style') || '') +
          ';padding-inline-end:' +
          (iconSize + 16) +
          'px;box-sizing:border-box;'
      );
    if (badge.parentNode !== frame) frame.append(badge);
  }
  const patchedPadding = (scope: Element, node: Element) =>
    scopes.get(scope)?.attributes.get(node)?.has('style');
  function restore(patch: TextPatch) {
    if (patch.node.data === patch.replacement) patch.node.data = patch.original;
  }
  function restoreAttribute(target: Element, key: string, patch: AttributePatch) {
    if (target.getAttribute(key) !== patch.replacement) return;
    if (patch.original === null) target.removeAttribute(key);
    else target.setAttribute(key, patch.original);
  }
  function restoreScope(scope: Element) {
    const state = scopes.get(scope);
    if (!state) return;
    for (const patch of state.text.values()) restore(patch);
    for (const [target, attrs] of state.attributes)
      for (const [key, patch] of attrs) restoreAttribute(target, key, patch);
    state.badge?.remove();
    scopes.delete(scope);
  }
  function prune() {
    for (const scope of scopes.keys()) if (!scope.isConnected) restoreScope(scope);
    for (const scope of classificationScopes.keys())
      if (!scope.isConnected) classificationScopes.delete(scope);
  }
  function clear() {
    generation++;
    document.dispatchEvent(new CustomEvent('rcs-native-identities-clear'));
    for (const scope of scopes.keys()) restoreScope(scope);
    classificationScopes.clear();
    pending.clear();
    refreshAll = directoryDirty = true;
    rootsSeen = new WeakSet();
    boundPayload = '';
    identities = null;
    wasActive = false;
    (globalThis.RCSDirectory as LabelDirectory | undefined)?.classify?.('native', []);
  }
  function setAttribute(scope: Element, target: Element, key: string, replacement: string) {
    const current = target.getAttribute(key);
    if (current === replacement) return;
    const { attributes } = scoped(scope);
    let attrs = attributes.get(target);
    if (!attrs) attributes.set(target, (attrs = new Map()));
    const previous = attrs.get(key);
    attrs.set(key, {
      original: previous?.replacement === current ? previous.original : current,
      replacement
    });
    target.setAttribute(key, replacement);
  }
  function eligible(person: DirectoryPerson | undefined) {
    return (
      person?.accountUnavailable && person.historicalName && /^[A-Za-z0-9_-]{3,20}$/.test(person.name || '')
    );
  }
  function label(scope: Element, target: Element | null, person?: DirectoryPerson) {
    if (!target || !person) {
      restoreScope(scope);
      return;
    }
    if (scopes.get(scope)?.person !== person.id) restoreScope(scope);
    const state = scoped(scope);
    state.person = person.id;
    for (const [node, patch] of state.text)
      if (!node.isConnected || node.data !== patch.replacement) state.text.delete(node);
    for (const [node] of state.attributes) if (!node.isConnected) state.attributes.delete(node);
    let anchor: Element | null = null;
    for (const root of A.roots(target)) {
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      let text: Text | null;
      while ((text = walker.nextNode() as Text | null)) {
        if (text.parentElement?.closest('style,script,[data-rcs-ui]')) continue;
        const value = text.data.trim();
        if (placeholders.has(value)) {
          const replacement = text.data.replace(value, person.name);
          state.text.set(text, { node: text, original: text.data, replacement });
          text.data = replacement;
          if (!anchor || !A.visible(anchor)) anchor = text.parentElement;
        } else if (value === person.name && (!anchor || !A.visible(anchor))) anchor = text.parentElement;
      }
    }
    if (!anchor) {
      restoreScope(scope);
      return;
    }
    for (const element of [scope, ...A.queryAll('a[aria-label], [aria-label^="Current chat"]', scope)]) {
      const value = element.getAttribute('aria-label');
      if (
        value &&
        (value.startsWith('Direct chat with ') ||
          value.startsWith('Current chat,') ||
          value.startsWith('View profile of user ') ||
          value.startsWith('[deleted] said '))
      ) {
        const replacement = value.replace('[deleted]', person.name);
        if (replacement !== value) setAttribute(scope, element, 'aria-label', replacement);
        setAttribute(scope, element, 'aria-description', describe(person).label);
      }
    }
    const row = scope.matches?.(A.selectors.row),
      kind = describe(person).kind;
    let badge = state.badge;
    if (badge && badge.dataset.kind !== kind) {
      badge.remove();
      badge = null;
    }
    if (!badge) state.badge = badge = buildBadge(person);
    if (row) placeInRow(scope, badge, person);
    else {
      badge.style.marginInlineStart = '6px';
      badge.style.verticalAlign = 'middle';
      if (badge.parentNode !== anchor) anchor.append(badge);
    }
  }
  function readDirectory(directory: ReadonlyMap<string, DirectoryRoom>): IdentifiedPeople {
    const people = new Map<string, DirectoryPerson>(),
      rooms = new Map<string, DirectoryPerson>();
    for (const record of directory.values()) {
      for (const person of record.identities || []) if (eligible(person)) people.set(person.id, person);
      if (
        record.type === 'direct' &&
        record.accountUnavailable &&
        record.historicalName &&
        record.participantIds?.length === 1
      ) {
        const person = {
          id: record.participantIds[0],
          name: record.name,
          avatar: record.avatar || '',
          accountUnavailable: true,
          historicalName: true,
          accountState: record.accountState || ''
        };
        if (eligible(person)) {
          people.set(person.id, people.get(person.id) || person);
          rooms.set(record.id, people.get(person.id)!);
        }
      }
    }
    return { people, rooms };
  }
  function parent(node: Node): Element | undefined {
    return (
      node.parentElement ||
      (node as ShadowRoot).host ||
      (node as Omit<Node, 'getRootNode'> & { getRootNode(): ShadowRoot }).getRootNode?.().host
    );
  }
  function closest(node: Node, selector: string) {
    for (let el: Node | undefined = node; el; el = parent(el))
      if ((el as Element).matches?.(selector)) return el as Element;
    return null;
  }
  function queue(scope?: Element | null) {
    if (refreshAll || !scope) return;
    // A whole-panel replacement is cheaper as one reconciliation. Ordinary
    // virtual-list appends and recycled rows fit in the incremental queue.
    if (pending.size >= 256) {
      pending.clear();
      refreshAll = true;
    } else pending.add(scope);
  }
  function mutations(records: MutationRecord[]) {
    if (refreshAll || !wasActive) return;
    for (const record of records) {
      const scope = closest(record.target, units);
      if (scope && (!scope.matches(room) || record.type === 'attributes')) queue(scope);
      if (record.type !== 'childList' || (!scope && !closest(record.target, chatShell))) continue;
      for (const node of record.addedNodes) {
        if (node.nodeType !== 1 || (node as Element).hasAttribute('data-rcs-ui')) continue;
        if ((node as Element).matches(units)) queue(node as Element);
        for (const child of (node as Element).querySelectorAll(units)) queue(child);
      }
    }
  }
  function invalidate() {
    directoryDirty = true;
    refreshAll = true;
  }
  async function update(
    directory: ReadonlyMap<string, DirectoryRoom>,
    index: LabelIndex,
    owner?: string,
    restoring = false,
    nativeRoots?: LabelRoot[]
  ) {
    if (inFlight || !globalThis.RCSData) return;
    if (nativeRoots && !restoring && !directoryDirty && !wasActive && identities) return;
    const roots = nativeRoots || A.chatRoots();
    if (nativeRoots) {
      for (const root of roots)
        if (!rootsSeen.has(root)) {
          rootsSeen.add(root);
          const host = (root as ShadowRoot).host || (root as Element);
          if (host.matches?.(row) || host.matches?.(message)) queue(host);
          else {
            const enclosing = closest(host, units);
            if (enclosing) queue(enclosing);
            else if (A.structuralChatRoots([root]).length) refreshAll = true;
          }
        }
    } else invalidate();

    const epoch = generation;
    inFlight = (async () => {
      const changed = directoryDirty || !identities;
      if (changed) {
        identities = readDirectory(directory);
        directoryDirty = false;
        refreshAll = true;
      }
      const { people, rooms } = identities!;
      if (!people.size && !restoring) {
        if (wasActive) clear();
        return;
      }
      wasActive = true;
      const checkBindings =
        changed || requestedOwner !== owner || requestedRestoring !== restoring || !boundPayload;
      if (!checkBindings && !refreshAll && !pending.size) {
        prune();
        return;
      }
      const full = refreshAll;
      const work = full
        ? new Set(
            roots.flatMap((root) => [
              ...((root as Element).matches?.(units) ? [root as Element] : []),
              ...root.querySelectorAll(units)
            ])
          )
        : new Set(pending);
      pending.clear();
      refreshAll = false;
      const needsBinding = [...work].some(
        (scope) =>
          (scope.localName === 'rs-timeline-event' &&
            (!scope.hasAttribute('data-rcs-event-id') || !A.messageIdentity(scope).bound)) ||
          (['rs-room', 'rs-rooms-nav-room', 'rs-room-list-item'].includes(scope.localName) &&
            !scope.hasAttribute('data-rcs-room-id'))
      );
      if (checkBindings || needsBinding || !nativeRoots) {
        const payload = {
          owner,
          people: [...people.values()].map((p) => ({ id: p.id, name: p.name, avatar: p.avatar || '' })),
          rooms: [...rooms].map(([id, p]) => ({ id, person: p.id })),
          restoring
        };
        const signature = JSON.stringify(payload);
        if (boundPayload !== signature || needsBinding || !nativeRoots) {
          const bindings = await RCSData!.request('native-bindings', payload).promise;
          if (epoch !== generation || (owner && bindings.owner !== owner)) return;
          boundPayload = signature;
        }
        requestedOwner = owner;
        requestedRestoring = restoring;
      }
      prune();
      if (!work.size) return;
      if (full) classificationScopes.clear();
      const classifyScope = (scope: Element, person?: DirectoryPerson) => {
        if (person && !person.accountState) classificationScopes.set(scope, person.id);
        else classificationScopes.delete(scope);
      };
      const roomIds = new Map<Element, string>();
      const getRoomId = (scope: Element | null) => {
        if (!scope) return '';
        if (!roomIds.has(scope)) roomIds.set(scope, A.roomKey(scope));
        return roomIds.get(scope)!;
      };
      for (const scope of work) {
        if (!scope.isConnected) continue;
        if (scope.matches(row)) {
          const person = rooms.get(A.conversation(scope).id);
          label(scope, A.query(A.selectors.name, scope), person);
          classifyScope(scope, person);
          continue;
        }
        const activeRoom = closest(scope, room);
        if (!activeRoom) continue;
        const roomId = getRoomId(activeRoom),
          person = rooms.get(roomId);
        classifyScope(activeRoom, person);
        if (scope === activeRoom) {
          // A recycled room can reuse the same header and timeline elements.
          if (!full)
            for (const nested of A.queryAll([header, introduction, message].join(', '), scope))
              work.add(nested);
        } else if (scope.matches(header)) {
          if (A.query(header, activeRoom) === scope) label(scope, scope, person);
        } else if (scope.matches(introduction))
          label(scope, A.query('.font-semibold, [data-testid="room-name"]', scope), person);
        else {
          const binding = A.messageIdentity(scope);
          const id = binding.id || (binding.sender ? null : A.message(scope).id);
          const sender = binding.sender || index.rooms.get(roomId)?.get(id!)?.sender;
          label(scope, A.query(A.selectors.author, scope), people.get(sender!));
        }
      }
      // Only people on screen are classified (deleted vs banned).
      const onScreen = new Set<string>();
      for (const [scope, id] of classificationScopes) {
        if (onScreen.size === 200) break;
        if (A.visible(scope)) onScreen.add(id);
      }
      (globalThis.RCSDirectory as LabelDirectory | undefined)?.classify?.('native', [...onScreen]);
    })()
      .catch(() => {
        refreshAll = true;
      })
      .finally(() => {
        inFlight = null;
      });
    await inFlight;
  }
  globalThis.RCSNativeLabels = Object.freeze({ update, clear, mutations, invalidate, queue, prune });
  for (const name of ['rcs-native-identities-start', 'rcs-native-identities-clear']) {
    document.addEventListener(name, () => {
      boundPayload = '';
    });
  }
})();
