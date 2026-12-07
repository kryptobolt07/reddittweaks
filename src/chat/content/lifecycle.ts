import { SearchControl } from './control';
import { css } from './constants';
import { env } from './env';
import { clearRetainedLists, icon, listContext, node } from './helpers';
import type {
  ActivityPayload,
  ChatKind,
  ChatSettingsMessage,
  ChatStartupSettingsResponse,
  ComposedNode,
  HistoryChangedPayload
} from './types';

// Ordinary Reddit pages have no chat. Finding the floating shell means scanning
// every div, so after a probe finds nothing the scan backs off (1.8 s up to 30 s)
// until chat appears, a candidate node is added, or the page announces its chat.
export const maxProbeDelay = 30000;
export const chatSelector = 'rs-app, rs-room, [data-testid="chat-room-list"], [data-testid="chat-room"]';
export const wakeProbe = () => {
  env.idle = false;
  env.probeDelay = 1800;
  env.probeAt = 0;
};
// Chat elements or a shell position only: Reddit's feed components also carry shadow roots (measured 2026-11-19).
export const chatCandidate = (node: Node) =>
  node.nodeType === 1 &&
  Boolean(
    env.A.chatNode?.(node) ||
      (node as Element).localName?.startsWith('rs-') ||
      (node as Element).matches?.(chatSelector)
  );
// Native virtualization replaces rows on every scroll. Reconcile those
// mutations once the gesture pauses, while bounding how long data can wait.
export const scrollQuietMs = 180,
  maxScrollDelayMs = 1200;
export function scrollActive() {
  return env.lastNativeScroll && Date.now() - env.lastNativeScroll < scrollQuietMs;
}
export function queueRefresh(delay: number) {
  clearTimeout(env.refreshTimer!);
  env.refreshTimer = setTimeout(() => {
    env.refreshTimer = null;
    if (scrollActive() && Date.now() - env.pendingSince < maxScrollDelayMs) {
      queueRefresh(Math.min(scrollQuietMs, maxScrollDelayMs - (Date.now() - env.pendingSince)));
      return;
    }
    env.scheduled = false;
    env.pendingSince = 0;
    refresh();
  }, delay);
}
export function schedule() {
  if (env.scheduled || env.stopped || !env.chatEnabled) return;
  env.scheduled = true;
  env.pendingSince = Date.now();
  queueRefresh(120);
}
export function nativeScroll(event: Event) {
  if (env.stopped || !env.chatEnabled || extensionNode(event.target as Node | null)) return;
  if (
    !event
      .composedPath()
      .some((node) => (((node as ShadowRoot).host || node) as Element).matches?.(env.A.selectors.scroller))
  )
    return;
  env.lastNativeScroll = Date.now();
}
export function composedParent(node: Node): Node | null | undefined {
  return (
    (node as Element).parentElement ||
    (node as ShadowRoot).host ||
    (node as ComposedNode).getRootNode?.().host
  );
}
export function extensionNode(node: Node | null | undefined) {
  for (let current: Node | null | undefined = node; current; current = composedParent(current))
    if ((current as Element).matches?.('[data-rcs-ui]')) return true;
  return false;
}
export function routeMutation(record: MutationRecord) {
  if (record.type === 'attributes') {
    if ((record.target as Element).matches?.(env.routeSelector)) return true;
    // Responsive routes can toggle a wrapper instead of the sidebar itself.
    for (const control of env.controls.values())
      if (control.kind === 'list')
        for (
          let current: Node | null | undefined = control.container;
          current;
          current = composedParent(current)
        )
          if (current === record.target) return true;
    return false;
  }
  if (
    record.type === 'childList' &&
    [...record.addedNodes, ...record.removedNodes].some(
      (node) =>
        !extensionNode(node) &&
        ((node as Element).matches?.(env.routeSelector) ||
          (node as Element).querySelector?.(env.routeSelector))
    )
  )
    return true;
  for (let current: Node | null | undefined = record.target; current; current = composedParent(current)) {
    if ((current as Element).matches?.('rs-room-list-header, rs-rooms-nav-filter')) return true;
    if ((current as Element).matches?.(env.A.selectors.row + ', ' + env.A.selectors.room)) return false;
  }
  return false;
}
export function scheduleNavigation() {
  if (env.stopped || !env.chatEnabled || env.fastScheduled) return;
  clearTimeout(env.refreshTimer!);
  env.refreshTimer = null;
  env.pendingSince = 0;
  env.scheduled = true;
  env.fastScheduled = true;
  // Mutation delivery precedes paint: remount retained search with the native
  // sidebar, rather than showing Reddit's list during the ordinary debounce.
  queueMicrotask(() => {
    env.fastScheduled = false;
    env.scheduled = false;
    if (env.stopped || !env.chatEnabled || !globalThis.document?.documentElement) return;
    refresh();
    cancelAnimationFrame(env.navigationFrame);
    let remaining = 2;
    const follow = () => {
      env.navigationFrame = 0;
      if (env.stopped || !env.chatEnabled || !globalThis.document?.documentElement || document.hidden) return;
      const pending =
        env.retainedLists.size ||
        [...env.controls.values()].some((control) => control.host.hidden && env.A.visible(control.container));
      if (!pending) return;
      refresh();
      if (--remaining > 0) env.navigationFrame = requestAnimationFrame(follow);
    };
    // Catch shadow roots attached during this route's Lit render. This is a
    // bounded UI discovery pass, not a new heartbeat or network operation.
    env.navigationFrame = requestAnimationFrame(follow);
  });
}
export function mutationsChanged(records: MutationRecord[]) {
  if (env.stopped || !env.chatEnabled || !globalThis.document?.documentElement) return;
  if (env.idle && Date.now() < env.probeAt) {
    // No chat on this page: only a node that could be chat (or its shell) is worth a scan.
    if (!records.some((record) => record.type === 'childList' && [...record.addedNodes].some(chatCandidate)))
      return;
    wakeProbe();
  }
  // Reddit re-rendering a chat (switching conversations) removes our bar with its own nodes. Put it back
  // before the next paint, like a route change, instead of after the 120 ms debounce (a visible collapse).
  const ours = (node: Node) =>
    node.nodeType === 1 &&
    ((node as Element).matches?.('[data-rcs-ui]') ||
      Boolean((node as Element).querySelector?.('[data-rcs-ui]')));
  const lostOurs = records.some(
    (record) =>
      record.type === 'childList' &&
      [...record.removedNodes].some(ours) &&
      [...record.removedNodes].some((node) => !extensionNode(node))
  );
  const native = records.filter(
    (record) =>
      !extensionNode(record.target) &&
      !(
        record.type === 'childList' &&
        [...record.addedNodes, ...record.removedNodes].length &&
        [...record.addedNodes, ...record.removedNodes].every(extensionNode)
      )
  );
  globalThis.RCSNativeLabels?.mutations(native);
  if (lostOurs) {
    scheduleNavigation();
    return;
  }
  if (!native.length) return;
  if (native.some(routeMutation)) scheduleNavigation();
  else schedule();
}
export function refresh() {
  if (env.stopped || !env.chatEnabled || !globalThis.document?.documentElement || document.hidden) return;
  if (env.idle && Date.now() < env.probeAt) return;
  const roots = env.A.chatRoots();
  globalThis.RCSChatStartup?.check(roots);
  const restoreSelector = 'button[aria-label="Maximize chat view"]';
  const chatSelector = 'rs-app, rs-rooms-nav, [data-testid="chat-room-list"], rs-room, ' + restoreSelector;
  const hasChat = roots.some((root) => root.matches?.(chatSelector) || root.querySelector?.(chatSelector));
  if (
    !hasChat &&
    !env.controls.size &&
    !env.observed.size &&
    !env.collapsedControl &&
    !env.openListRequested
  ) {
    if (env.hydrateUntil > Date.now()) startHeartbeat();
    else stopHeartbeat();
    env.idle = true;
    env.probeAt = Date.now() + env.probeDelay;
    env.probeDelay = Math.min(env.probeDelay * 2, maxProbeDelay);
    return;
  }
  env.idle = false;
  env.probeDelay = 1800;
  watchChatDocument();
  startHeartbeat();
  const observedRoots = env.A.structuralChatRoots ? env.A.structuralChatRoots(roots) : roots;
  const liveRoots = new Set(observedRoots);
  for (const [root, observer] of env.observed)
    if (!liveRoots.has(root)) {
      observer.disconnect();
      root.removeEventListener('scroll', nativeScroll, true);
      env.observed.delete(root);
    }
  for (const root of observedRoots)
    if (!env.observed.has(root)) {
      const observer = new MutationObserver(mutationsChanged);
      root.addEventListener('scroll', nativeScroll, { capture: true, passive: true });
      // Omit style/class/characterData so virtual-scroll transforms and typing don't wake refresh() on every frame.
      observer.observe(root, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: [
          'room',
          'room-id',
          'channel-id',
          'data-room-id',
          'data-rcs-room-id',
          'data-id',
          'data-rcs-event-id',
          'data-rcs-sender',
          'data-rcs-author-self',
          'hidden',
          'selected',
          'aria-selected',
          'aria-current'
        ]
      });
      env.observed.set(root, observer);
    }
  const find = (selector: string) =>
    [
      ...new Set(
        roots.flatMap((root) => [
          ...(root.matches?.(selector) ? [root] : []),
          ...root.querySelectorAll<HTMLElement>(selector)
        ])
      )
    ] as HTMLElement[];
  const lists = find(env.A.selectors.list).filter(env.A.visible);
  // Some chat versions put list items straight into rs-app. Scope to their parent.
  if (!lists.length) {
    const row = find(env.A.selectors.row).find(env.A.visible);
    if (row) lists.push(((row.parentNode as ShadowRoot).host || row.parentElement) as HTMLElement);
  }
  const rooms = find(env.A.selectors.room).filter(env.A.visible);
  const live = new Map<HTMLElement, ChatKind>([
    ...lists.map((list): [HTMLElement, ChatKind] => [list, 'list']),
    ...rooms.map((room): [HTMLElement, ChatKind] => [room, 'messages'])
  ]);
  for (const [container, control] of env.controls)
    if (!live.has(container) || !control.host.isConnected) {
      if (control.kind === 'list' && typeof control.suspend === 'function') {
        control.suspend();
        if (container.isConnected && control.host.isConnected) continue;
        const owner = control.owner || globalThis.RCSDirectory?.getOwner?.(),
          context = control.listContext || listContext(container);
        if (owner) {
          const old = env.retainedLists.get(context);
          if (old?.control !== control) old?.control.destroy();
          env.retainedLists.delete(context);
          env.retainedLists.set(context, { owner, control });
          while (env.retainedLists.size > 4) {
            const key = env.retainedLists.keys().next().value;
            env.retainedLists.get(key!)!.control.destroy();
            env.retainedLists.delete(key!);
          }
          env.controls.delete(container);
          continue;
        }
      }
      control.destroy();
      env.controls.delete(container);
    }
  for (const [container, kind] of live) {
    if (!env.controls.has(container)) {
      const context = listContext(container),
        retained = kind === 'list' ? env.retainedLists.get(context) : null,
        owner = globalThis.RCSDirectory?.getOwner?.();
      if (retained && owner && retained.owner === owner) {
        env.retainedLists.delete(context);
        retained.control.resume(container);
        env.controls.set(container, retained.control);
      } else {
        if (retained) {
          retained.control.destroy();
          env.retainedLists.delete(context);
        }
        const control = new SearchControl(container, kind);
        if (kind === 'list') control.listContext = context;
        env.controls.set(container, control);
      }
    } else {
      const control = env.controls.get(container)!;
      if (control.suspended) control.resume(container);
      else control.sync();
    }
  }
  // The minimized bar lives in a separate shadow root from rs-app.
  const restore = roots
    .flatMap((root) => [...root.querySelectorAll<HTMLElement>(restoreSelector)])
    .find(env.A.visible);
  if (
    env.collapsedControl &&
    (!env.collapsedControl.host.isConnected || !restore || env.collapsedControl.restore !== restore)
  ) {
    env.collapsedControl.host.remove();
    env.collapsedControl = null;
  }
  if (restore && !env.collapsedControl) {
    const host = node('span');
    host.setAttribute('data-rcs-ui', 'minimized-search');
    host.style.cssText =
      'position:absolute;inset-inline-end:30px;top:50%;transform:translateY(-50%);display:inline-flex;z-index:2;';
    const root = host.attachShadow({ mode: 'open' });
    const button = icon('search', 'Search chats', () => {
      env.openListRequested = true;
      restore.click();
      schedule();
    });
    root.append(node('style', '', css), button);
    restore.parentElement!.append(host);
    env.collapsedControl = { host, restore };
  }
  if (env.openListRequested) {
    const list = [...env.controls.values()].find((control) => control.kind === 'list');
    if (list) {
      list.open();
      env.openListRequested = false;
    }
  }
  if (!hasChat && !env.controls.size && !env.collapsedControl) {
    stopHeartbeat();
    stopWatchingChatDocument();
  }
  if (env.controls.size && !globalThis.RCSDirectory?.getStartup?.().pending)
    globalThis.RCSNativeLabels?.update(
      env.directory as never,
      env.index as never,
      globalThis.RCSDirectory?.getOwner(),
      [...env.controls.values()].some((c) => c.kind === 'list' && c.loading),
      roots
    );
  else globalThis.RCSNativeLabels?.prune();
}
export function teardownChatUI() {
  clearTimeout(env.refreshTimer!);
  env.refreshTimer = null;
  cancelAnimationFrame(env.navigationFrame);
  env.navigationFrame = 0;
  env.scheduled = false;
  env.fastScheduled = false;
  env.openListRequested = false;
  for (const [root, rootObserver] of env.observed) {
    rootObserver.disconnect();
    root.removeEventListener('scroll', nativeScroll, true);
  }
  env.observed.clear();
  clearRetainedLists();
  for (const control of env.controls.values()) control.destroy();
  env.controls.clear();
  env.collapsedControl?.host.remove();
  env.collapsedControl = null;
  globalThis.RCSNativeLabels?.clear();
}
export function setChatEnabled(next: unknown) {
  const value = next !== false;
  globalThis.RCSMessages?.setEnabled?.(value);
  globalThis.RCSDirectory?.setEnabled?.(value);
  if (!value) globalThis.RCSChatStartup?.stop?.();
  if (env.chatEnabled === value) return;
  env.chatEnabled = value;
  if (!env.chatEnabled) {
    stopHeartbeat();
    stopWatchingChatDocument();
    teardownChatUI();
    return;
  }
  if (env.stopped) return;
  wakeProbe();
  refresh();
}
export function stopHeartbeat() {
  clearTimeout(env.heartbeat);
  env.heartbeat = 0;
}
export function startHeartbeat() {
  if (env.heartbeat || document.hidden) return;
  env.heartbeat = setTimeout(
    () => {
      env.heartbeat = 0;
      if (!env.stopped && env.chatEnabled && !document.hidden) refresh();
    },
    env.controls.size ? 18000 : 1800
  );
}
export function watchChatDocument() {
  if (env.stopDocumentObservation) return;
  const changed = (records: MutationRecord[]) => {
    if (env.chatEnabled && !globalThis.RTPostMenuDOM?.onlyMenuChanges(records)) mutationsChanged(records);
  };
  const hub = globalThis.RTCore?.observer;
  if (hub?.subscribeRecords) {
    env.stopDocumentObservation = hub.subscribeRecords(changed);
    return;
  }
  const observer = new MutationObserver(changed);
  observer.observe(document, { childList: true, subtree: true });
  env.stopDocumentObservation = () => observer.disconnect();
}
export function stopWatchingChatDocument() {
  env.stopDocumentObservation?.();
  env.stopDocumentObservation = null;
}
export function chatAppeared() {
  if (!env.chatEnabled || env.stopped) return;
  env.hydrateUntil = Date.now() + 4500;
  wakeProbe();
  schedule();
}
export const publishChatSync = (value: unknown) => {
  env.fasterChatSync = value === true;
  document.dispatchEvent(new CustomEvent('rcs-chat-sync-settings', { detail: env.fasterChatSync }));
};
export const onChatSyncReady = () =>
  document.dispatchEvent(new CustomEvent('rcs-chat-sync-settings', { detail: env.fasterChatSync }));

export function installContentListeners() {
  env.routeSelector = env.A.selectors.list + ', rs-app, #resizable, rs-room-list-header, rs-rooms-nav-filter';
  globalThis.RCSDirectory?.onChange((value) => {
    if (value.accountChanged) clearRetainedLists();
    if (value.accountStates) {
      // A deleted-or-banned lookup finished: reflect it in the shared records without reloading anything.
      for (const state of value.accountStates)
        for (const [id, record] of env.directory) {
          if (record.participantIds?.length !== 1 || record.participantIds[0] !== state.id) continue;
          env.directory.set(id, {
            ...record,
            ...(state.accountState ? { accountState: state.accountState } : {}),
            identities: (record.identities || []).map((person) =>
              person.id === state.id
                ? {
                    ...person,
                    ...(state.accountState ? { accountState: state.accountState } : {}),
                    accountStateCheckedAt: state.accountStateCheckedAt
                  }
                : person
            )
          });
        }
      for (const control of env.controls.values()) if (!control.panel.hidden) control.render();
      schedule();
      return;
    }
    if (value.fromStorage || value.restored) {
      for (const record of value.records || [])
        env.directory.set(record.id, { ...env.directory.get(record.id), ...record });
      for (const control of env.controls.values()) if (!control.panel.hidden) control.render();
      schedule();
      return;
    }
    if (value.accountChanged) {
      globalThis.RCSNativeLabels?.clear();
      env.directory.clear();
      env.index.clear();
      env.completeRooms.clear();
      for (const control of env.controls.values()) {
        control.cancelLoad();
        control.resetSaved();
        control.input.value = '';
        control.notice = '';
        control.render();
      }
    }
    env.directoryComplete = false;
    for (const control of env.controls.values())
      if (control.kind === 'list') {
        control.complete = false;
        if (!control.stoppedByUser || value.accountChanged) control.ensureData();
      }
  });
  document.addEventListener('rcs-conversation-activity', (event) => {
    let value: ActivityPayload | undefined;
    try {
      value = JSON.parse(event.detail);
    } catch {
      return;
    }
    const owner = globalThis.RCSDirectory?.getOwner();
    if (!owner || value?.owner !== owner) return;
    let changed = false;
    for (const [id, meta] of Object.entries(value.roomMeta || {})) {
      const record = env.directory.get(id);
      if (
        record &&
        Number.isFinite(meta.unreadCount) &&
        meta.unreadCount! >= 0 &&
        record.unreadCount !== meta.unreadCount
      ) {
        env.directory.set(id, { ...record, unreadCount: meta.unreadCount });
        changed = true;
      }
    }
    if (changed)
      for (const control of env.controls.values())
        if (control.kind === 'list') {
          control.cacheVersion = (control.cacheVersion || 0) + 1;
          control.render();
        }
  });
  document.addEventListener('rcs-history-changed', (event) => {
    let value: HistoryChangedPayload | undefined;
    try {
      value = JSON.parse(event.detail);
    } catch {
      return;
    }
    const owner = globalThis.RCSDirectory?.getOwner();
    if ((owner && value?.owner !== owner) || typeof value?.roomId !== 'string') return;
    if (value.evicted) {
      env.index.drop(value.roomId);
      return;
    }
    env.index.upsert(value.roomId, value.records || [], {
      authoritative: true,
      redacted: value.redacted || []
    });
    for (const room of env.controls.keys())
      if (room.matches(env.A.selectors.room) && env.A.roomKey(room) === value.roomId)
        globalThis.RCSNativeLabels?.queue(room);
    value.complete ? env.completeRooms.add(value.roomId) : env.completeRooms.delete(value.roomId);
    for (const control of env.controls.values())
      if (control.kind === 'messages' && control.room === value.roomId) {
        control.complete = Boolean(value.complete);
        if (value.dateInvalidated) control.dateCompleteKey = '';
        if (!control.panel.hidden) control.scheduleResultsUpdate();
        if (!value.identityOnly && !value.complete && !control.bar.hidden && !control.stoppedByUser)
          control.ensureData();
      }
  });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopHeartbeat();
    else if (env.observed.size || env.controls.size || env.hydrateUntil > Date.now()) chatAppeared();
  });
  for (const name of ['rcs-chat-present', 'rcs-chat-starting']) document.addEventListener(name, chatAppeared);
  document.addEventListener('rcs-chat-sync-ready', onChatSyncReady);
  if (globalThis.chrome?.runtime?.id && chrome.runtime.sendMessage) {
    env.onChatSettings = (message: ChatSettingsMessage | undefined, sender?: { id?: string }) => {
      if (
        sender?.id === chrome.runtime.id &&
        message?.scope === 'rt-posts' &&
        message.action === 'settings-changed'
      ) {
        setChatEnabled(message.settings?.chatSearch !== false);
        publishChatSync(message.settings?.fasterChatSync);
      }
    };
    try {
      chrome.runtime.onMessage?.addListener(env.onChatSettings);
    } catch {}
    (
      globalThis.RCSChatStartup?.getSettings?.() ||
      Promise.resolve().then(() => chrome.runtime.sendMessage({ scope: 'rt-posts', action: 'get-settings' }))
    )
      .then(
        (response: ChatStartupSettingsResponse | undefined) => {
          if (!env.stopped && response?.ok) {
            setChatEnabled(response.settings?.chatSearch !== false);
            publishChatSync(response.settings?.fasterChatSync);
          }
        },
        () => {}
      )
      .finally(() => globalThis.RCSChatStartup?.finishSettings?.());
  }
  globalThis.RCSContent = Object.freeze({ setEnabled: setChatEnabled, isEnabled: () => env.chatEnabled });
  window.addEventListener('pagehide', (event) => {
    if (event.persisted) return;
    env.stopped = true;
    stopHeartbeat();
    stopWatchingChatDocument();
    document.removeEventListener('rcs-chat-sync-ready', onChatSyncReady);
    if (env.onChatSettings)
      try {
        chrome.runtime?.onMessage?.removeListener!(env.onChatSettings);
      } catch {}
    teardownChatUI();
    env.index.clear();
    env.directory.clear();
    env.completeRooms.clear();
  });
  if (!globalThis.chrome?.runtime?.id) watchChatDocument();
  refresh();
}
