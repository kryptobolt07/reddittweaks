// This fallback also supports standalone fixtures which do not start RTCore.
export function watchDocumentChildren(callback: (records: MutationRecord[]) => void): () => void {
  const hub = globalThis.RTCore?.observer;
  if (hub?.subscribeRecords) return hub.subscribeRecords(callback);
  const observer = new MutationObserver(callback);
  observer.observe(document, { childList: true, subtree: true });
  return () => observer.disconnect();
}
