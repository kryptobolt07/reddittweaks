/* Pooled document MutationObserver with per-frame batching. */
import { env } from './rt-core-state';
import { finishTraverseBar, NAV_SURFACE, notifyRoute } from './rt-routes';

const raf = (callback: FrameRequestCallback) =>
  (globalThis.requestAnimationFrame || ((fn) => setTimeout(fn, 16)))(callback);

// Pooled MutationObserver hub with per-frame batching.
const observerSubscribers = new Set<(batch: RTObserverBatch) => void>();
const recordSubscribers = new Map<(records: MutationRecord[]) => void, Set<string>>();
const pendingAdded = new Set<Node>();
const pendingRemoved = new Set<Node>();
let rootObserver: MutationObserver | null = null;
let rootAttributeKey: string | null = null;
let flushFrame = 0;
let hiddenFlush = 0;

function flushObserver() {
  if (flushFrame) (globalThis.cancelAnimationFrame || clearTimeout)(flushFrame);
  flushFrame = 0;
  clearTimeout(hiddenFlush);
  hiddenFlush = 0;
  const added: Element[] = [];
  for (const node of pendingAdded) if (node.nodeType === 1 && node.isConnected) added.push(node as Element);
  const removed: Element[] = [];
  for (const node of pendingRemoved)
    if (node.nodeType === 1 && !node.isConnected) removed.push(node as Element);
  pendingAdded.clear();
  pendingRemoved.clear();

  if (env.routeSubscribers.size && location.href !== env.lastHref) notifyRoute({ navType: 'mutation' });
  if (
    env.navBar &&
    !env.navBar.outgoing?.deref()?.isConnected &&
    added.some((node) => node.matches?.(NAV_SURFACE) || node.querySelector?.(NAV_SURFACE))
  ) {
    finishTraverseBar();
  }
  if (!added.length && !removed.length) return;
  const batch = { added, removed };
  for (const fn of [...observerSubscribers]) {
    try {
      fn(batch);
    } catch {}
  }
}

export function ensureRootObserver() {
  if (typeof MutationObserver !== 'function') return;
  rootObserver ||= new MutationObserver((records) => {
    // Child-list clients keep their native targets and pre-paint timing. Attribute
    // clients only receive their own filtered records in original delivery order.
    const children = records.every((record) => record.type === 'childList')
      ? records
      : records.filter((record) => record.type === 'childList');
    for (const [fn, attributes] of [...recordSubscribers]) {
      if (!recordSubscribers.has(fn)) continue;
      const matching =
        attributes.size && children !== records
          ? records.filter((record) => record.type === 'childList' || attributes.has(record.attributeName!))
          : children;
      if (matching.length) {
        try {
          fn(matching);
        } catch {}
      }
    }
    if (!observerSubscribers.size && !env.routeSubscribers.size) return;
    for (const record of children) {
      for (const node of record.addedNodes) {
        if (node.nodeType === 1) {
          pendingAdded.add(node);
          pendingRemoved.delete(node);
        }
      }
      for (const node of record.removedNodes) {
        if (node.nodeType === 1) pendingRemoved.add(node);
      }
    }
    if (!pendingAdded.size && !pendingRemoved.size) return;
    flushFrame ||= raf(flushObserver);
    // A hidden tab runs no frames: waiting for one would keep every node removed meanwhile.
    if (document.hidden) hiddenFlush ||= setTimeout(flushObserver, 250);
  });
  const attributeFilter = [...new Set([...recordSubscribers.values()].flatMap((set) => [...set]))].sort();
  const key = attributeFilter.join(',');
  if (key === rootAttributeKey) return;
  rootAttributeKey = key;
  rootObserver.observe(document, {
    childList: true,
    subtree: true,
    ...(attributeFilter.length ? { attributes: true, attributeFilter } : {})
  });
}

export function teardownRootObserverIfIdle() {
  if (observerSubscribers.size || env.routeSubscribers.size || recordSubscribers.size) {
    ensureRootObserver();
    return;
  }
  if (rootObserver) {
    rootObserver.disconnect();
    rootObserver = null;
    rootAttributeKey = null;
  }
  pendingAdded.clear();
  pendingRemoved.clear();
  if (flushFrame) (globalThis.cancelAnimationFrame || clearTimeout)(flushFrame);
  flushFrame = 0;
  clearTimeout(hiddenFlush);
  hiddenFlush = 0;
}

function subscribeObserver(fn: (batch: RTObserverBatch) => void): () => void {
  if (typeof fn !== 'function') return () => {};
  observerSubscribers.add(fn);
  ensureRootObserver();
  return () => {
    observerSubscribers.delete(fn);
    teardownRootObserverIfIdle();
  };
}

function subscribeRecords(
  fn: (records: MutationRecord[]) => void,
  attributeFilter: readonly string[] = []
): () => void {
  recordSubscribers.set(fn, new Set(attributeFilter));
  ensureRootObserver();
  return () => {
    recordSubscribers.delete(fn);
    teardownRootObserverIfIdle();
  };
}

function watchSelector(
  selector: string,
  { onAdd, onRemove, existing = true }: RTWatchSelectorOptions = {}
): () => void {
  if (typeof selector !== 'string' || !selector) return () => {};
  const seen = new WeakSet<Element>();
  const visitAdd = (el: Element) => {
    if (!el?.isConnected || seen.has(el)) return;
    seen.add(el);
    if (typeof onAdd === 'function') {
      try {
        onAdd(el);
      } catch {}
    }
  };
  const visitRemove = (el: Element) => {
    if (!seen.has(el)) return;
    seen.delete(el);
    if (typeof onRemove === 'function') {
      try {
        onRemove(el);
      } catch {}
    }
  };
  if (existing && document.querySelectorAll) {
    for (const el of document.querySelectorAll(selector)) visitAdd(el);
  }
  return subscribeObserver(({ added, removed }) => {
    if (onAdd) {
      for (const root of added) {
        if (root.matches?.(selector)) visitAdd(root);
        for (const el of root.querySelectorAll?.(selector) || []) visitAdd(el);
      }
    }
    if (onRemove) {
      for (const root of removed) {
        if (root.matches?.(selector)) visitRemove(root);
        for (const el of root.querySelectorAll?.(selector) || []) visitRemove(el);
      }
    }
  });
}

export const observer = Object.freeze({
  subscribe: subscribeObserver,
  subscribeRecords,
  watchSelector
});
