// A deleted comment's permalink carries Reddit's own toast, <faceplate-alert message="This comment no
// longer exists">, which plays when Reddit's scripts start it. Hold it (it is parsed long before they
// load) until the restorer answers: then show Reddit's toast with our wording, or the original.
export const permalinkComment = () =>
  (window.location || globalThis.location)?.pathname
    ?.match(
      /^\/(?:r\/[^/]+\/|user\/[^/]+\/)?comments\/[a-z0-9]{1,10}\/(?:[^/]+\/)?comment\/([a-z0-9]{1,32})\/?$/i
    )?.[1]
    ?.toLowerCase() || '';
export const heldAlert: {
  node: HTMLElement | null;
  anchor: Comment | null;
  timer: number;
  id: string;
  resolved: string;
} = { node: null, anchor: null, timer: 0, id: '', resolved: '' };
export function releaseAlert(node: Node) {
  const { anchor } = heldAlert;
  heldAlert.resolved = heldAlert.id;
  clearTimeout(heldAlert.timer);
  heldAlert.node = null;
  heldAlert.anchor = null;
  heldAlert.timer = 0;
  if (anchor?.isConnected) anchor.replaceWith(node);
  else anchor?.remove();
}
export function holdAlert(doc: Document) {
  if (heldAlert.node) return;
  const id = permalinkComment();
  if (!id || heldAlert.resolved === id) return;
  const alert = [...doc.querySelectorAll<HTMLElement>('faceplate-alert[message]:not([data-rt-ui])')].find(
    (node) => /no longer exists/i.test(node.getAttribute('message') || '')
  );
  if (!alert) return;
  const anchor = doc.createComment('rt-comment-alert');
  alert.replaceWith(anchor);
  heldAlert.node = alert;
  heldAlert.anchor = anchor;
  heldAlert.id = id;
  // Never lose Reddit's message: show it if no answer arrives in time.
  heldAlert.timer = setTimeout(() => resolveCommentAlert(id, ''), 10000);
}
// status: 'deleted' or 'removed' once the archive filled in this comment; '' to show Reddit's own toast.
export function resolveCommentAlert(id: string, status: 'deleted' | 'removed' | 'blocked' | '') {
  if (
    !heldAlert.node ||
    heldAlert.id !==
      String(id || '')
        .toLowerCase()
        .replace(/^t1_/, '')
  )
    return false;
  const original = heldAlert.node;
  if (status !== 'deleted' && status !== 'removed') {
    releaseAlert(original);
    return true;
  }
  const alert = original.cloneNode(false) as HTMLElement;
  alert.dataset.rtUi = 'comment-alert';
  alert.setAttribute(
    'message',
    (status === 'removed' ? 'Removed' : 'Deleted') + ' comment retrieved from Arctic Shift'
  );
  releaseAlert(alert);
  return true;
}
