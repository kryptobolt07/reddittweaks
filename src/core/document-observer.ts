// Use the shared observer in the extension document. Standalone fixtures and other documents keep their own watcher.
export function watchDocumentChildren(
  callback: (records: MutationRecord[]) => void,
  attributeFilter: readonly string[] = [],
  doc: Document = document
): () => void {
  const hub = globalThis.RTCore?.observer;
  if (doc === document && hub?.subscribeRecords) return hub.subscribeRecords(callback, attributeFilter);
  const Observer = doc.defaultView?.MutationObserver || MutationObserver;
  const observer = new Observer(callback);
  observer.observe(doc, {
    childList: true,
    subtree: true,
    ...(attributeFilter.length ? { attributes: true, attributeFilter: [...attributeFilter] } : {})
  });
  return () => observer.disconnect();
}
